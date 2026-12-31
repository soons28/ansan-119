const { google } = require('googleapis');

const SPREADSHEET_ID = '1uO9wHuO9c629s54pCfExWHUVdeB-wj1d71p1hRlYkQU';
const BOARD_SPREADSHEET_ID = '1VNBJIelsZbX9A0HOcROcnVAwlqZeI0j3pIklwkk9NVA';
const SHEET_TITLE = '관리소민원';
const BOARD_SHEET_TITLE = '입점자게시판';
const MASTER_PASSWORDS = ['3686'];
const OFFICE_PASSWORDS = ['ansan1234'];
const VALID_STATUSES = ['접수대기', '확인중', '처리중', '처리완료', '보류'];

function getRole(pw) {
  const s = String(pw || '').trim();
  if (MASTER_PASSWORDS.includes(s)) return 'master';
  if (OFFICE_PASSWORDS.includes(s)) return 'office';
  return 'user';
}

function isStaff(role) {
  return role === 'master' || role === 'office';
}

function getAuth() {
  return new google.auth.JWT(
    (process.env.GOOGLE_CLIENT_EMAIL ? process.env.GOOGLE_CLIENT_EMAIL.trim() : ''),
    null,
    (process.env.GOOGLE_PRIVATE_KEY ? process.env.GOOGLE_PRIVATE_KEY.trim().replace(/\\n/g, '\n') : ''),
    ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets']
  );
}

function maskName(name) {
  const s = (name || '').trim();
  if (!s) return '입점자';
  if (s.length <= 1) return '*';
  if (s.length === 2) return s[0] + '*';
  return s[0] + '*'.repeat(s.length - 2) + s[s.length - 1];
}

function maskPhone(phone) {
  const s = (phone || '').trim();
  if (!s) return '';
  if (s.length < 4) return '****';
  return s.slice(0, 3) + '-****-' + s.slice(-4);
}

function parsePhotos(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getKstTimestamp() {
  const now = new Date();
  const kstDate = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return kstDate.toISOString().replace('T', ' ').substring(0, 19);
}

async function handleGet(req, res, sheets) {
  const adminPw = req.query?.adminPw ? String(req.query.adminPw).trim() : '';
  const role = getRole(adminPw);
  const isAdmin = isStaff(role);

  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const targetSheet = (meta.data.sheets || []).find(s => s.properties.title === SHEET_TITLE);
  if (!targetSheet) {
    return res.status(200).json({ success: true, items: [], isAdmin, role });
  }

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2:Q`
  });

  const rows = getRows.data.values || [];
  const items = rows
    .filter(row => row && row[0])
    .map(row => {
      const isPrivate = (row[9] || 'N').trim() === 'Y';
      const showFull = !isPrivate || isAdmin;
      return {
        id: row[0] || '',
        category: row[1] || '기타건의',
        title: showFull ? (row[2] || '') : '비공개 민원입니다.',
        content: showFull ? (row[3] || '') : '',
        location: showFull ? (row[4] || '') : '',
        unitNo: row[5] || '',
        author: isAdmin ? (row[6] || '') : maskName(row[6]),
        phone: isAdmin ? (row[7] || '') : maskPhone(row[7]),
        photos: showFull ? parsePhotos(row[8]) : [],
        isPrivate,
        status: row[11] || '접수대기',
        adminReply: showFull ? (row[12] || '') : '',
        adminName: row[13] || '',
        createdAt: row[14] || '',
        updatedAt: row[15] || '',
        unlocked: showFull
      };
    })
    .reverse();

  return res.status(200).json({ success: true, items, isAdmin, role });
}

async function handleUnlock(body, res, sheets) {
  const id = String(body.id || '').trim();
  const pin = String(body.pin || '').trim();
  const adminPw = String(body.adminPw || '').trim();
  const isAdmin = isStaff(getRole(adminPw));

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2:Q`
  });
  const rows = getRows.data.values || [];
  const row = rows.find(r => (r[0] || '').trim() === id);
  if (!row) {
    return res.status(404).json({ success: false, message: '민원을 찾을 수 없습니다.' });
  }
  const rowPin = (row[10] || '').trim();
  const isPrivate = (row[9] || 'N').trim() === 'Y';
  if (isPrivate && !isAdmin && pin !== rowPin) {
    return res.status(403).json({ success: false, message: '비밀번호가 일치하지 않습니다.' });
  }

  return res.status(200).json({
    success: true,
    item: {
      id: row[0] || '',
      category: row[1] || '기타건의',
      title: row[2] || '',
      content: row[3] || '',
      location: row[4] || '',
      unitNo: row[5] || '',
      author: row[6] || '',
      phone: isAdmin || pin === rowPin ? (row[7] || '') : maskPhone(row[7]),
      photos: parsePhotos(row[8]),
      isPrivate,
      status: row[11] || '접수대기',
      adminReply: row[12] || '',
      adminName: row[13] || '',
      createdAt: row[14] || '',
      updatedAt: row[15] || '',
      unlocked: true
    }
  });
}

async function handleSave(req, res, sheets) {
  const {
    category, title, content, location = '',
    unitNo, author, phone = '', photos = [],
    isPrivate = false, pin
  } = req.body || {};

  if (!category || !title || !content || !unitNo || !author || !pin) {
    return res.status(400).json({ success: false, message: '필수 항목을 모두 입력해주세요.' });
  }

  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const targetSheet = (meta.data.sheets || []).find(s => s.properties.title === SHEET_TITLE);

  if (!targetSheet) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      resource: { requests: [{ addSheet: { properties: { title: SHEET_TITLE } } }] }
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!A1:R1`,
      valueInputOption: 'RAW',
      resource: {
        values: [[
          '접수번호', '민원유형', '제목', '내용', '발생위치',
          '동호수', '작성자', '연락처', '첨부사진', '비공개여부',
          'PIN', '처리상태', '관리소답변', '담당자', '접수일시',
          '처리일시', 'IP주소', '사용기기'
        ]]
      }
    });
  } else {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!R1`,
      valueInputOption: 'RAW',
      resource: { values: [['사용기기']] }
    });
  }

  const timestampStr = getKstTimestamp();
  const datePart = timestampStr.slice(0, 10).replace(/-/g, '');
  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2:A`
  });
  const existingIds = (getRows.data.values || []).map(r => r[0] || '');
  const todayPrefix = `MW-${datePart}-`;
  const todayCount = existingIds.filter(id => id.startsWith(todayPrefix)).length + 1;
  const receiptId = `${todayPrefix}${String(todayCount).padStart(3, '0')}`;

  const clientIp = getClientIp(req);
  const clientDevice = getClientDevice(req);
  const safePhotos = Array.isArray(photos) ? photos.slice(0, 3) : [];

  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2`,
    valueInputOption: 'RAW',
    resource: {
      values: [[
        receiptId, String(category).trim(), String(title).trim(), String(content).trim(),
        String(location).trim(), String(unitNo).trim(), String(author).trim(), String(phone).trim(),
        JSON.stringify(safePhotos), isPrivate ? 'Y' : 'N', String(pin).trim(),
        '접수대기', '', '', timestampStr, timestampStr, clientIp, clientDevice
      ]]
    }
  });

  return res.status(200).json({ success: true, id: receiptId, createdAt: timestampStr });
}

async function handleUpdate(body, res, sheets) {
  const { id, status, adminReply = '', adminName = '관리사무소', adminPw } = body;
  if (!isStaff(getRole(adminPw))) {
    return res.status(403).json({ success: false, message: '관리자 비밀번호가 일치하지 않습니다.' });
  }
  if (!id || !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, message: '올바른 접수번호와 처리상태를 입력해주세요.' });
  }

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2:A`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) {
    return res.status(404).json({ success: false, message: '해당 민원을 찾을 수 없습니다.' });
  }

  const rowNumber = idx + 2;
  const updatedAt = getKstTimestamp();

  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!L${rowNumber}:N${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[status, String(adminReply).trim(), String(adminName).trim() || '관리사무소']] }
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!P${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[updatedAt]] }
  });

  return res.status(200).json({ success: true, updatedAt });
}

async function handleDelete(body, res, sheets) {
  const { id, pin = '', adminPw = '' } = body;
  if (!id) {
    return res.status(400).json({ success: false, message: '접수번호가 필요합니다.' });
  }
  const role = getRole(adminPw);
  const isMaster = role === 'master';

  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const targetSheet = (meta.data.sheets || []).find(s => s.properties.title === SHEET_TITLE);
  if (!targetSheet) {
    return res.status(404).json({ success: false, message: '시트를 찾을 수 없습니다.' });
  }

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TITLE}!A2:K`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) {
    return res.status(404).json({ success: false, message: '해당 민원을 찾을 수 없습니다.' });
  }

  const rowPin = (rows[idx][10] || '').trim();
  if (!isMaster) {
    if (role === 'office') {
      return res.status(403).json({ success: false, message: '관리소 계정에는 삭제 권한이 없습니다. (마스터 또는 작성자 본인만 삭제 가능)' });
    }
    if (!String(pin).trim() || String(pin).trim() !== rowPin) {
      return res.status(403).json({ success: false, message: '비밀번호가 일치하지 않습니다.' });
    }
  }

  const rowIndexZeroBased = idx + 1;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    resource: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: targetSheet.properties.sheetId,
            dimension: 'ROWS',
            startIndex: rowIndexZeroBased,
            endIndex: rowIndexZeroBased + 1
          }
        }
      }]
    }
  });

  return res.status(200).json({ success: true });
}

function parseJsonArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'Unknown IP';
}

function getClientDevice(req) {
  return req.headers['user-agent'] || 'Unknown Device';
}

async function ensureBoardSheet(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: BOARD_SPREADSHEET_ID });
  const requests = [];
  if (meta.data.properties?.title !== '게시판 ip저장') {
    requests.push({
      updateSpreadsheetProperties: {
        properties: { title: '게시판 ip저장' },
        fields: 'title'
      }
    });
  }
  const targetSheet = (meta.data.sheets || []).find(s => s.properties.title === BOARD_SHEET_TITLE);
  if (!targetSheet) {
    requests.push({ addSheet: { properties: { title: BOARD_SHEET_TITLE } } });
  }
  if (requests.length > 0) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: BOARD_SPREADSHEET_ID,
      resource: { requests }
    });
  }
  if (!targetSheet) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: BOARD_SPREADSHEET_ID,
      range: `${BOARD_SHEET_TITLE}!A1:O1`,
      valueInputOption: 'RAW',
      resource: {
        values: [[
          '글번호', '카테고리', '제목', '내용', '동호수',
          '작성자', '첨부사진', 'PIN', '좋아요', '댓글',
          '상단고정', '작성일시', 'IP주소', '게시글링크', '사용기기'
        ]]
      }
    });
    const meta2 = await sheets.spreadsheets.get({ spreadsheetId: BOARD_SPREADSHEET_ID });
    return (meta2.data.sheets || []).find(s => s.properties.title === BOARD_SHEET_TITLE);
  }
  await sheets.spreadsheets.values.update({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!N1:O1`,
    valueInputOption: 'RAW',
    resource: { values: [['게시글링크', '사용기기']] }
  });
  return targetSheet;
}

async function handleBoardGet(req, res, sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: BOARD_SPREADSHEET_ID });
  const targetSheet = (meta.data.sheets || []).find(s => s.properties.title === BOARD_SHEET_TITLE);
  if (!targetSheet) {
    return res.status(200).json({ success: true, posts: [] });
  }

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:L`
  });
  const rows = getRows.data.values || [];
  const posts = rows
    .filter(r => r && r[0])
    .map(r => ({
      id: r[0] || '',
      category: r[1] || '자유글',
      title: r[2] || '',
      content: r[3] || '',
      unitNo: r[4] || '',
      author: r[5] || '',
      photos: parseJsonArray(r[6]),
      likes: parseInt(r[8] || '0', 10) || 0,
      comments: parseJsonArray(r[9]).map(({ ip, device, ...rest }) => rest),
      isPinned: (r[10] || 'N').trim() === 'Y',
      createdAt: r[11] || ''
    }))
    .reverse()
    .sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));

  return res.status(200).json({ success: true, posts });
}

async function handleBoardSave(req, res, sheets) {
  const { category = '자유글', title, content, unitNo, author, photos = [], pin, adminPw = '' } = req.body || {};
  if (!title || !content || !unitNo || !author || !pin) {
    return res.status(400).json({ success: false, message: '필수 항목을 모두 입력해주세요.' });
  }

  await ensureBoardSheet(sheets);
  const timestampStr = getKstTimestamp();
  const datePart = timestampStr.slice(0, 10).replace(/-/g, '');

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:A`
  });
  const existingIds = (getRows.data.values || []).map(r => r[0] || '');
  const prefix = `BD-${datePart}-`;
  const count = existingIds.filter(id => id.startsWith(prefix)).length + 1;
  const postId = `${prefix}${String(count).padStart(3, '0')}`;

  const clientIp = getClientIp(req);
  const clientDevice = getClientDevice(req);
  const safePhotos = Array.isArray(photos) ? photos.slice(0, 3) : [];
  const isStaffUser = isStaff(getRole(adminPw));
  const postUrl = `https://ansan-admin-portal.vercel.app/?post=${postId}`;

  await sheets.spreadsheets.values.append({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2`,
    valueInputOption: 'RAW',
    resource: {
      values: [[
        postId, String(category).trim(), String(title).trim(), String(content).trim(),
        String(unitNo).trim(), String(author).trim(), JSON.stringify(safePhotos),
        String(pin).trim(), 0, '[]', isStaffUser ? 'Y' : 'N', timestampStr, clientIp, postUrl, clientDevice
      ]]
    }
  });

  return res.status(200).json({ success: true, id: postId, createdAt: timestampStr });
}

async function handleBoardLike(body, res, sheets) {
  const id = String(body.id || '').trim();
  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:I`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === id);
  if (idx === -1) return res.status(404).json({ success: false, message: '게시글을 찾을 수 없습니다.' });

  const rowNumber = idx + 2;
  const nextLikes = (parseInt(rows[idx][8] || '0', 10) || 0) + 1;
  await sheets.spreadsheets.values.update({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!I${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[nextLikes]] }
  });
  return res.status(200).json({ success: true, likes: nextLikes });
}

async function handleBoardComment(req, res, sheets) {
  const { id, author, unitNo = '', text } = req.body || {};
  if (!id || !author || !text) {
    return res.status(400).json({ success: false, message: '작성자와 댓글 내용을 입력해주세요.' });
  }
  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:J`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) return res.status(404).json({ success: false, message: '게시글을 찾을 수 없습니다.' });

  const rowNumber = idx + 2;
  const comments = parseJsonArray(rows[idx][9]);
  const newComment = {
    id: `CM-${Date.now()}`,
    author: String(author).trim(),
    unitNo: String(unitNo).trim(),
    text: String(text).trim(),
    createdAt: getKstTimestamp(),
    ip: getClientIp(req),
    device: getClientDevice(req)
  };
  comments.push(newComment);

  await sheets.spreadsheets.values.update({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!J${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[JSON.stringify(comments)]] }
  });
  return res.status(200).json({ success: true, comments: comments.map(({ ip, device, ...rest }) => rest) });
}

async function handleBoardDeleteComment(body, res, sheets) {
  const { id, commentId, adminPw = '' } = body;
  if (!isStaff(getRole(adminPw))) {
    return res.status(403).json({ success: false, message: '관리자만 댓글을 삭제할 수 있습니다.' });
  }
  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:J`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) return res.status(404).json({ success: false, message: '게시글을 찾을 수 없습니다.' });

  const rowNumber = idx + 2;
  const comments = parseJsonArray(rows[idx][9]).filter(c => c.id !== commentId);
  await sheets.spreadsheets.values.update({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!J${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[JSON.stringify(comments)]] }
  });
  return res.status(200).json({ success: true, comments });
}

async function handleBoardPin(body, res, sheets) {
  const { id, adminPw = '' } = body;
  if (!isStaff(getRole(adminPw))) {
    return res.status(403).json({ success: false, message: '관리자만 상단 고정을 변경할 수 있습니다.' });
  }
  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:K`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) return res.status(404).json({ success: false, message: '게시글을 찾을 수 없습니다.' });

  const rowNumber = idx + 2;
  const nextPin = (rows[idx][10] || 'N').trim() === 'Y' ? 'N' : 'Y';
  await sheets.spreadsheets.values.update({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!K${rowNumber}`,
    valueInputOption: 'RAW',
    resource: { values: [[nextPin]] }
  });
  return res.status(200).json({ success: true, isPinned: nextPin === 'Y' });
}

async function handleBoardDelete(body, res, sheets) {
  const { id, pin = '', adminPw = '' } = body;
  if (!id) return res.status(400).json({ success: false, message: '글번호가 필요합니다.' });

  const isStaffUser = isStaff(getRole(adminPw));
  const targetSheet = await ensureBoardSheet(sheets);

  const getRows = await sheets.spreadsheets.values.get({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    range: `${BOARD_SHEET_TITLE}!A2:H`
  });
  const rows = getRows.data.values || [];
  const idx = rows.findIndex(r => (r[0] || '').trim() === String(id).trim());
  if (idx === -1) return res.status(404).json({ success: false, message: '게시글을 찾을 수 없습니다.' });

  const rowPin = (rows[idx][7] || '').trim();
  if (!isStaffUser && (!String(pin).trim() || String(pin).trim() !== rowPin)) {
    return res.status(403).json({ success: false, message: '비밀번호가 일치하지 않습니다.' });
  }

  const rowIndexZeroBased = idx + 1;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: BOARD_SPREADSHEET_ID,
    resource: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: targetSheet.properties.sheetId,
            dimension: 'ROWS',
            startIndex: rowIndexZeroBased,
            endIndex: rowIndexZeroBased + 1
          }
        }
      }]
    }
  });
  return res.status(200).json({ success: true });
}

async function handler(req, res) {
  try {
    const auth = getAuth();
    const sheets = google.sheets({ version: 'v4', auth });

    if (req.method === 'GET') {
      if (req.query?.type === 'board') return await handleBoardGet(req, res, sheets);
      return await handleGet(req, res, sheets);
    }
    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action || 'save';
      if (action === 'unlock') return await handleUnlock(body, res, sheets);
      if (action === 'update') return await handleUpdate(body, res, sheets);
      if (action === 'delete') return await handleDelete(body, res, sheets);
      if (action === 'board_save') return await handleBoardSave(req, res, sheets);
      if (action === 'board_like') return await handleBoardLike(body, res, sheets);
      if (action === 'board_comment') return await handleBoardComment(req, res, sheets);
      if (action === 'board_delete_comment') return await handleBoardDeleteComment(body, res, sheets);
      if (action === 'board_pin') return await handleBoardPin(body, res, sheets);
      if (action === 'board_delete') return await handleBoardDelete(body, res, sheets);
      return await handleSave(req, res, sheets);
    }
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error) {
    console.error('API Error in minwon:', error);
    return res.status(500).json({ success: false, message: error.toString() });
  }
}

module.exports = handler;

