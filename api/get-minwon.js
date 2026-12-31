const { google } = require('googleapis');

const SPREADSHEET_ID = '1uO9wHuO9c629s54pCfExWHUVdeB-wj1d71p1hRlYkQU';
const SHEET_TITLE = '관리소민원';
const ADMIN_PASSWORDS = ['1234', 'ansan1234'];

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

async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  const params = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  const targetId = params.id ? String(params.id).trim() : '';
  const pin = params.pin ? String(params.pin).trim() : '';
  const adminPw = params.adminPw ? String(params.adminPw).trim() : '';
  const isAdmin = ADMIN_PASSWORDS.includes(adminPw);

  try {
    const auth = getAuth();
    const sheets = google.sheets({ version: 'v4', auth });

    const spreadsheetMetadata = await sheets.spreadsheets.get({
      spreadsheetId: SPREADSHEET_ID
    });
    const existingSheets = spreadsheetMetadata.data.sheets || [];
    const targetSheet = existingSheets.find(s => s.properties.title === SHEET_TITLE);

    if (!targetSheet) {
      return res.status(200).json({ success: true, items: [] });
    }

    const getRows = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!A2:Q`
    });

    const rows = getRows.data.values || [];

    // If unlocking a single private item with PIN or adminPw
    if (targetId) {
      const row = rows.find(r => (r[0] || '').trim() === targetId);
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
      .reverse(); // newest first

    return res.status(200).json({ success: true, items, isAdmin });
  } catch (error) {
    console.error('API Error in get-minwon:', error);
    return res.status(500).json({ success: false, message: error.toString() });
  }
}

module.exports = handler;

