const SUPABASE_URL = 'https://faibppvwdtppowvcfxfr.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZhaWJwcHZ3ZHRwcG93dmNmeGZyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ4Mjg1MjIsImV4cCI6MjEwMDQwNDUyMn0.tz8Sn-nTSQoPRLtZDjoZLa5L86WOC3JU9SWU3YPzlO0';
const supabaseClient = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const CATEGORY_ICONS = {
  '전기/조명': '⚡',
  '설비/누수': '🚿',
  '공용시설': '🏢',
  '주차/차량': '🚗',
  '청소/방역': '🧹',
  '소음/질서': '🔊',
  '관리비/행정': '📋',
  '기타건의': '💬'
};

let allMinwon = [];
let statusFilter = '전체';
let adminPw = '';
let adminRole = 'user'; // 'user' | 'office' | 'master'
let isAdminMode = false;
let pendingPhotos = []; // { dataUrl, file }
let currentDetailItem = null;

function selectCategory(btn) {
  document.querySelectorAll('.cat-tile').forEach(el => el.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('selectedCategory').value = btn.dataset.cat;
}

function switchTab(tab) {
  const isSubmit = tab === 'submit';
  document.getElementById('tabBtnSubmit').classList.toggle('active', isSubmit);
  document.getElementById('tabBtnList').classList.toggle('active', !isSubmit);
  document.getElementById('tabSubmit').classList.toggle('active', isSubmit);
  document.getElementById('tabList').classList.toggle('active', !isSubmit);
  if (!isSubmit && allMinwon.length === 0) {
    fetchMinwonList();
  }
}

async function toggleAdminMode() {
  if (isAdminMode) {
    isAdminMode = false;
    adminRole = 'user';
    adminPw = '';
    document.getElementById('adminToggleBtn').classList.remove('active');
    document.getElementById('adminToggleText').innerText = '관리소 모드';
    await fetchMinwonList();
    return;
  }
  const input = prompt('관리소 또는 마스터 비밀번호를 입력하세요:');
  if (!input) return;
  const pw = input.trim();
  if (pw === '3686') {
    adminRole = 'master';
  } else if (pw === '1234' || pw === 'ansan1234') {
    adminRole = 'office';
  } else {
    alert('비밀번호가 일치하지 않습니다.');
    return;
  }
  adminPw = pw;
  isAdminMode = true;
  document.getElementById('adminToggleBtn').classList.add('active');
  document.getElementById('adminToggleText').innerText =
    adminRole === 'master' ? '마스터 인증됨' : '관리소 인증됨';
  await fetchMinwonList();
  switchTab('list');
}

// 이미지 압축 (가로 최대 900px, JPEG 0.72) + 원본 Image 보관
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const maxW = 900;
        let w = img.width;
        let h = img.height;
        if (w > maxW) {
          h = Math.round((h * maxW) / w);
          w = maxW;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          blob => {
            const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
            resolve({ blob, dataUrl, img });
          },
          'image/jpeg',
          0.72
        );
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Supabase 업로드 실패 시 Google Sheets 셀 용량(50,000자)에 맞게 자동 축소
function fitDataUrlToBudget(img, maxChars) {
  const steps = [
    [640, 0.6],
    [480, 0.55],
    [400, 0.5],
    [320, 0.45],
    [240, 0.4]
  ];
  for (const [maxW, q] of steps) {
    let w = img.width;
    let h = img.height;
    if (w > maxW) {
      h = Math.round((h * maxW) / w);
      w = maxW;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length <= maxChars) return url;
  }
  return '';
}

document.getElementById('photoInput').addEventListener('change', async e => {
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    if (pendingPhotos.length >= 3) {
      alert('사진은 최대 3장까지 첨부할 수 있습니다.');
      break;
    }
    try {
      const compressed = await compressImage(file);
      pendingPhotos.push(compressed);
    } catch {
      alert('이미지를 처리하는 중 오류가 발생했습니다.');
    }
  }
  e.target.value = '';
  renderPhotoPreviews();
});

function renderPhotoPreviews() {
  const listEl = document.getElementById('photoPreviewList');
  document.getElementById('photoCountLabel').innerText = `사진 추가 (${pendingPhotos.length}/3)`;
  listEl.innerHTML = pendingPhotos
    .map(
      (p, idx) => `
      <div class="photo-thumb-wrap">
        <img src="${p.dataUrl}" alt="첨부사진 ${idx + 1}">
        <button type="button" class="photo-remove-btn" onclick="removePhoto(${idx})">✕</button>
      </div>`
    )
    .join('');
}

function removePhoto(idx) {
  pendingPhotos.splice(idx, 1);
  renderPhotoPreviews();
}

async function uploadPhotos() {
  const urls = [];
  const total = Math.max(1, pendingPhotos.length);
  const perPhotoBudget = Math.floor(42000 / total);

  for (const p of pendingPhotos) {
    if (supabaseClient && p.blob) {
      const path = `minwon_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
      const { error } = await supabaseClient.storage.from('notice-files').upload(path, p.blob, {
        contentType: 'image/jpeg'
      });
      if (!error) {
        const { data } = supabaseClient.storage.from('notice-files').getPublicUrl(path);
        if (data?.publicUrl) {
          urls.push(data.publicUrl);
          continue;
        }
      }
    }
    // Fallback: Google Sheets 셀 제한(50,000자)에 맞춰 자동 압축하여 저장
    if (p.dataUrl && p.dataUrl.length <= perPhotoBudget) {
      urls.push(p.dataUrl);
    } else if (p.img) {
      const fitted = fitDataUrlToBudget(p.img, perPhotoBudget);
      if (fitted) urls.push(fitted);
    }
  }
  return urls;
}

document.getElementById('minwonForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = document.getElementById('submitBtn');
  const pin = document.getElementById('pin').value.trim();
  if (!/^\d{4}$/.test(pin)) {
    alert('비밀번호는 숫자 4자리로 입력해주세요.');
    return;
  }

  btn.disabled = true;
  btn.innerText = '사진 업로드 및 접수 중...';

  try {
    const photoUrls = await uploadPhotos();
    const payload = {
      category: document.getElementById('selectedCategory').value,
      title: document.getElementById('title').value.trim(),
      location: document.getElementById('location').value.trim(),
      content: document.getElementById('content').value.trim(),
      unitNo: document.getElementById('unitNo').value.trim(),
      author: document.getElementById('author').value.trim(),
      phone: document.getElementById('phone').value.trim(),
      pin,
      isPrivate: document.getElementById('isPrivate').checked,
      photos: photoUrls
    };

    const res = await fetch('/api/minwon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save', ...payload })
    });
    const result = await res.json();

    if (!result.success) {
      throw new Error(result.message || '접수에 실패했습니다.');
    }

    document.getElementById('receiptIdText').innerText = result.id;
    document.getElementById('receiptModal').classList.add('active');
    document.getElementById('minwonForm').reset();
    document.getElementById('isPrivate').checked = true;
    pendingPhotos = [];
    renderPhotoPreviews();
    await fetchMinwonList();
  } catch (err) {
    alert('민원 접수 실패: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '관리사무소에 민원 접수하기';
  }
});

async function fetchMinwonList() {
  const container = document.getElementById('minwonListContainer');
  container.innerHTML = '<div class="empty-state">민원 내역을 불러오는 중입니다...</div>';

  try {
    const qs = isAdminMode ? `?adminPw=${encodeURIComponent(adminPw)}` : '';
    const res = await fetch(`/api/minwon${qs}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    allMinwon = data.items || [];
    updateSummaryCounts();
    renderList();
  } catch (err) {
    container.innerHTML = `<div class="empty-state">목록을 불러오지 못했습니다.<br>${escapeHtml(err.message)}</div>`;
  }
}

function updateSummaryCounts() {
  const total = allMinwon.length;
  const pending = allMinwon.filter(i => i.status === '접수대기').length;
  const progress = allMinwon.filter(i => i.status === '확인중' || i.status === '처리중').length;
  const done = allMinwon.filter(i => i.status === '처리완료').length;

  document.getElementById('countAll').innerText = total;
  document.getElementById('countPending').innerText = pending;
  document.getElementById('countProgress').innerText = progress;
  document.getElementById('countDone').innerText = done;
}

function quickFilterStatus(status) {
  switchTab('list');
  if (status === '처리중') {
    setStatusFilter('처리중');
  } else {
    setStatusFilter(status);
  }
  document.querySelectorAll('.summary-card').forEach(c => {
    c.classList.toggle('active', c.dataset.filter === status);
  });
}

function setStatusFilter(status) {
  statusFilter = status;
  document.querySelectorAll('#statusPills .pill').forEach(p => {
    p.classList.toggle('active', p.dataset.status === status);
  });
  renderList();
}

function renderList() {
  const container = document.getElementById('minwonListContainer');
  const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
  const cat = document.getElementById('catFilter').value;

  const filtered = allMinwon.filter(item => {
    if (statusFilter !== '전체' && item.status !== statusFilter) return false;
    if (cat !== '전체' && item.category !== cat) return false;
    if (q) {
      const hay = `${item.id} ${item.title} ${item.unitNo} ${item.category} ${item.location}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty-state">조건에 해당하는 민원이 없습니다.</div>';
    return;
  }

  container.innerHTML = filtered
    .map(item => {
      const icon = CATEGORY_ICONS[item.category] || '💬';
      const dateShort = (item.createdAt || '').slice(0, 10);
      const hasReply = Boolean(item.adminReply && item.adminReply.trim());
      const photoCount = Array.isArray(item.photos) ? item.photos.length : 0;

      return `
        <div class="minwon-card" onclick="openMinwonDetail('${escapeHtml(item.id)}')">
          <div class="card-top-row">
            <div class="badges-left">
              <span class="cat-badge">${icon} ${escapeHtml(item.category)}</span>
              <span class="status-badge status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
            </div>
            <span class="card-date">${escapeHtml(dateShort)}</span>
          </div>
          <h3 class="card-title">
            ${item.isPrivate ? '🔒 ' : ''}${escapeHtml(item.title)}
          </h3>
          <p class="card-snippet">
            ${item.unlocked ? escapeHtml(item.content) : '작성자와 관리소만 열람할 수 있는 비공개 민원입니다.'}
          </p>
          <div class="card-bottom-row">
            <span>${escapeHtml(item.unitNo)} · ${escapeHtml(item.author)} · ${escapeHtml(item.id)}</span>
            <div class="card-indicators">
              ${photoCount > 0 ? `<span class="ind-photo">📷 ${photoCount}</span>` : ''}
              ${hasReply ? `<span class="ind-reply">💬 답변완료</span>` : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

async function openMinwonDetail(id) {
  let item = allMinwon.find(i => i.id === id);
  if (!item) return;

  if (item.isPrivate && !item.unlocked && !isAdminMode) {
    const pin = prompt('비공개 민원입니다. 접수 시 입력한 비밀번호 4자리를 입력하세요:');
    if (!pin) return;
    try {
      const res = await fetch('/api/minwon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unlock', id, pin: pin.trim() })
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || '비밀번호가 일치하지 않습니다.');
        return;
      }
      item = data.item;
      item._pin = pin.trim();
    } catch (err) {
      alert('열람 오류: ' + err.message);
      return;
    }
  }

  currentDetailItem = item;
  renderDetailModal(item);
  document.getElementById('detailModal').classList.add('active');
}

function renderDetailModal(item) {
  const icon = CATEGORY_ICONS[item.category] || '💬';
  document.getElementById('detailId').innerText = item.id;
  document.getElementById('detailCategory').innerText = `${icon} ${item.category}`;
  document.getElementById('detailTitle').innerText = item.title;
  document.getElementById('detailMeta').innerText =
    `${item.unitNo} · ${item.author}${item.phone ? ` (${item.phone})` : ''} · 접수 ${item.createdAt}`;

  const locEl = document.getElementById('detailLocation');
  if (item.location) {
    locEl.style.display = 'block';
    locEl.innerText = `📍 발생 위치: ${item.location}`;
  } else {
    locEl.style.display = 'none';
  }

  document.getElementById('detailContent').innerText = item.content || '';

  const photosEl = document.getElementById('detailPhotos');
  photosEl.className = 'detail-photos';
  if (Array.isArray(item.photos) && item.photos.length > 0) {
    photosEl.classList.add(`count-${Math.min(3, item.photos.length)}`);
    photosEl.innerHTML = item.photos
      .map(url => `<img src="${url}" alt="첨부사진 (클릭 시 확대)" title="클릭하면 크게 볼 수 있습니다" onclick="openLightbox('${url}')">`)
      .join('');
  } else {
    photosEl.innerHTML = '';
  }

  // Stepper
  const order = ['접수대기', '확인중', '처리중', '처리완료'];
  const currentIdx = order.indexOf(item.status);
  document.querySelectorAll('#detailStepper .step').forEach((el, idx) => {
    el.classList.remove('done', 'current');
    if (currentIdx !== -1) {
      if (idx < currentIdx) el.classList.add('done');
      if (idx === currentIdx) el.classList.add('current');
    }
  });

  // Reply
  document.getElementById('detailUpdatedAt').innerText =
    item.adminReply ? `${item.adminName || '관리사무소'} · ${item.updatedAt}` : '';
  document.getElementById('detailReplyText').innerText =
    item.adminReply || '담당자 확인 대기중입니다.';

  // Admin panel, Print button & Delete permission (office cannot delete)
  const adminPanel = document.getElementById('adminActionPanel');
  const printBtn = document.getElementById('adminPrintBtn');
  const deleteBtn = document.getElementById('deleteMinwonBtn');
  if (isAdminMode) {
    adminPanel.style.display = 'block';
    if (printBtn) printBtn.style.display = 'inline-block';
    if (deleteBtn) deleteBtn.style.display = adminRole === 'master' ? 'inline-block' : 'none';
    document.getElementById('adminStatusSelect').value = item.status || '접수대기';
    document.getElementById('adminNameInput').value = item.adminName || '관리사무소';
    document.getElementById('adminReplyInput').value = item.adminReply || '';
  } else {
    adminPanel.style.display = 'none';
    if (printBtn) printBtn.style.display = 'none';
    if (deleteBtn) deleteBtn.style.display = 'inline-block';
  }
}

async function saveAdminUpdate() {
  if (!currentDetailItem || !isAdminMode) return;
  const btn = document.getElementById('adminSaveBtn');
  btn.disabled = true;
  btn.innerText = '저장 중...';

  try {
    const res = await fetch('/api/minwon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update',
        id: currentDetailItem.id,
        status: document.getElementById('adminStatusSelect').value,
        adminName: document.getElementById('adminNameInput').value.trim(),
        adminReply: document.getElementById('adminReplyInput').value.trim(),
        adminPw
      })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    alert('처리상태 및 답변이 저장되었습니다.');
    closeModal('detailModal');
    await fetchMinwonList();
  } catch (err) {
    alert('저장 실패: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '답변 및 상태 저장';
  }
}

async function deleteCurrentMinwon() {
  if (!currentDetailItem) return;
  if (adminRole === 'office') {
    alert('관리소 계정에는 삭제 권한이 없습니다. (마스터 또는 작성자 본인만 삭제 가능)');
    return;
  }
  let pin = currentDetailItem._pin || '';
  if (adminRole !== 'master' && !pin) {
    pin = prompt('민원을 삭제하려면 접수 시 입력한 비밀번호 4자리를 입력하세요:');
    if (!pin) return;
  } else if (!confirm('이 민원을 삭제하시겠습니까?')) {
    return;
  }

  try {
    const res = await fetch('/api/minwon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'delete',
        id: currentDetailItem.id,
        pin: pin.trim(),
        adminPw: adminRole === 'master' ? adminPw : ''
      })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    alert('민원이 삭제되었습니다.');
    closeModal('detailModal');
    await fetchMinwonList();
  } catch (err) {
    alert('삭제 실패: ' + err.message);
  }
}

function goToListAfterSubmit() {
  closeModal('receiptModal');
  switchTab('list');
}

function openLightbox(url) {
  document.getElementById('lightboxImg').src = url;
  document.getElementById('lightboxModal').classList.add('active');
}

function closeModal(id, event) {
  if (event && event.target !== event.currentTarget) return;
  document.getElementById(id).classList.remove('active');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function openPdfPreview() {
  if (!currentDetailItem) return;
  const item = currentDetailItem;
  const icon = CATEGORY_ICONS[item.category] || '💬';
  const nowStr = new Date().toLocaleString('ko-KR');
  const photosHtml =
    Array.isArray(item.photos) && item.photos.length > 0
      ? `<div class="doc-photos-grid count-${Math.min(3, item.photos.length)}">${item.photos
          .map((u, idx) => `<img src="${u}" alt="현장사진 ${idx + 1}" crossorigin="anonymous">`)
          .join('')}</div>`
      : '첨부된 사진 없음';

  document.getElementById('printableDoc').innerHTML = `
    <div class="doc-header">
      <div class="doc-title-block">
        <h2>민원 접수 및 처리 기록서</h2>
        <p>안산유통상가 관리사무소 · 접수번호: ${escapeHtml(item.id)}</p>
      </div>
      <table class="approval-table">
        <tr><th>담당</th><th>팀장</th><th>소장</th></tr>
        <tr><td></td><td></td><td></td></tr>
      </table>
    </div>

    <table class="doc-table">
      <tr>
        <th>접수번호</th><td>${escapeHtml(item.id)}</td>
        <th>접수일시</th><td>${escapeHtml(item.createdAt)}</td>
      </tr>
      <tr>
        <th>민원유형</th><td>${icon} ${escapeHtml(item.category)}</td>
        <th>처리상태</th><td><strong>${escapeHtml(item.status)}</strong></td>
      </tr>
      <tr>
        <th>동 / 호수</th><td>${escapeHtml(item.unitNo)}</td>
        <th>신청인</th><td>${escapeHtml(item.author)} ${item.phone ? `(${escapeHtml(item.phone)})` : ''}</td>
      </tr>
      <tr>
        <th>발생위치</th><td colspan="3">${escapeHtml(item.location || '-')}</td>
      </tr>
      <tr>
        <th>민원제목</th><td colspan="3"><strong>${escapeHtml(item.title)}</strong></td>
      </tr>
      <tr>
        <th>상세내용</th>
        <td colspan="3"><div class="doc-content-cell">${escapeHtml(item.content)}</div></td>
      </tr>
      <tr>
        <th>현장사진</th>
        <td colspan="3">${photosHtml}</td>
      </tr>
    </table>

    <table class="doc-table">
      <tr>
        <th>처리부서</th><td>${escapeHtml(item.adminName || '관리사무소')}</td>
        <th>처리일시</th><td>${escapeHtml(item.adminReply ? item.updatedAt : '-')}</td>
      </tr>
      <tr>
        <th>관리소 답변</th>
        <td colspan="3"><div class="doc-content-cell">${escapeHtml(item.adminReply || '담당자 확인 대기중입니다.')}</div></td>
      </tr>
    </table>

    <div class="doc-footer">
      안산유통상가 관리사무소 행정지원 포털 · 출력일시: ${escapeHtml(nowStr)}
    </div>
  `;

  document.getElementById('pdfPreviewModal').classList.add('active');
}

function printMinwonDoc() {
  window.print();
}

async function downloadMinwonPdf() {
  if (!currentDetailItem) return;
  const el = document.getElementById('printableDoc');
  const btn = document.getElementById('btnDownloadPdf');

  if (typeof window.html2pdf === 'undefined') {
    alert('PDF 변환 모듈을 불러오는 중입니다. 잠시 후 다시 시도하거나 인쇄하기 → PDF로 저장을 이용해주세요.');
    return;
  }

  btn.disabled = true;
  btn.innerText = 'PDF 생성 중...';

  try {
    const filename = `민원처리서_${currentDetailItem.id}.pdf`;
    await window.html2pdf()
      .set({
        margin: 8,
        filename,
        image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      })
      .from(el)
      .save();
  } catch (err) {
    alert('PDF 생성 오류: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '📥 PDF 저장';
  }
}

fetchMinwonList();

