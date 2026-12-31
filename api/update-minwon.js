const { google } = require('googleapis');

const SPREADSHEET_ID = '1uO9wHuO9c629s54pCfExWHUVdeB-wj1d71p1hRlYkQU';
const SHEET_TITLE = '관리소민원';
const ADMIN_PASSWORDS = ['1234', 'ansan1234'];
const VALID_STATUSES = ['접수대기', '확인중', '처리중', '처리완료', '보류'];

function getAuth() {
  return new google.auth.JWT(
    (process.env.GOOGLE_CLIENT_EMAIL ? process.env.GOOGLE_CLIENT_EMAIL.trim() : ''),
    null,
    (process.env.GOOGLE_PRIVATE_KEY ? process.env.GOOGLE_PRIVATE_KEY.trim().replace(/\\n/g, '\n') : ''),
    ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets']
  );
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  const { id, status, adminReply = '', adminName = '관리사무소', adminPw } = req.body || {};

  if (!ADMIN_PASSWORDS.includes(String(adminPw || '').trim())) {
    return res.status(403).json({ success: false, message: '관리자 비밀번호가 일치하지 않습니다.' });
  }

  if (!id || !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, message: '올바른 접수번호와 처리상태를 입력해주세요.' });
  }

  try {
    const auth = getAuth();
    const sheets = google.sheets({ version: 'v4', auth });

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
    const now = new Date();
    const kstDate = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const updatedAt = kstDate.toISOString().replace('T', ' ').substring(0, 19);

    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!L${rowNumber}:N${rowNumber}`,
      valueInputOption: 'RAW',
      resource: {
        values: [[status, String(adminReply).trim(), String(adminName).trim() || '관리사무소']]
      }
    });

    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!P${rowNumber}`,
      valueInputOption: 'RAW',
      resource: {
        values: [[updatedAt]]
      }
    });

    return res.status(200).json({ success: true, updatedAt });
  } catch (error) {
    console.error('API Error in update-minwon:', error);
    return res.status(500).json({ success: false, message: error.toString() });
  }
}

module.exports = handler;

