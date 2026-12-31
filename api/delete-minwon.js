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

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  const { id, pin = '', adminPw = '' } = req.body || {};
  if (!id) {
    return res.status(400).json({ success: false, message: '접수번호가 필요합니다.' });
  }

  const isAdmin = ADMIN_PASSWORDS.includes(String(adminPw).trim());

  try {
    const auth = getAuth();
    const sheets = google.sheets({ version: 'v4', auth });

    const spreadsheetMetadata = await sheets.spreadsheets.get({
      spreadsheetId: SPREADSHEET_ID
    });
    const targetSheet = (spreadsheetMetadata.data.sheets || []).find(s => s.properties.title === SHEET_TITLE);
    if (!targetSheet) {
      return res.status(404).json({ success: false, message: '시트를 찾을 수 없습니다.' });
    }
    const sheetId = targetSheet.properties.sheetId;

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
    if (!isAdmin && String(pin).trim() !== rowPin) {
      return res.status(403).json({ success: false, message: '비밀번호가 일치하지 않습니다.' });
    }

    const rowIndexZeroBased = idx + 1; // A2 is row index 1
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      resource: {
        requests: [{
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowIndexZeroBased,
              endIndex: rowIndexZeroBased + 1
            }
          }
        }]
      }
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('API Error in delete-minwon:', error);
    return res.status(500).json({ success: false, message: error.toString() });
  }
}

module.exports = handler;

