const { google } = require('googleapis');

const SPREADSHEET_ID = '1uO9wHuO9c629s54pCfExWHUVdeB-wj1d71p1hRlYkQU';
const SHEET_TITLE = '관리소민원';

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

  const {
    category,
    title,
    content,
    location = '',
    unitNo,
    author,
    phone = '',
    photos = [],
    isPrivate = false,
    pin
  } = req.body || {};

  if (!category || !title || !content || !unitNo || !author || !pin) {
    return res.status(400).json({ success: false, message: '필수 항목을 모두 입력해주세요.' });
  }

  try {
    const auth = getAuth();
    const sheets = google.sheets({ version: 'v4', auth });

    const spreadsheetMetadata = await sheets.spreadsheets.get({
      spreadsheetId: SPREADSHEET_ID
    });
    const existingSheets = spreadsheetMetadata.data.sheets || [];
    const targetSheet = existingSheets.find(s => s.properties.title === SHEET_TITLE);

    if (!targetSheet) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SPREADSHEET_ID,
        resource: {
          requests: [{ addSheet: { properties: { title: SHEET_TITLE } } }]
        }
      });

      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `${SHEET_TITLE}!A1:Q1`,
        valueInputOption: 'RAW',
        resource: {
          values: [[
            '접수번호', '민원유형', '제목', '내용', '발생위치',
            '동호수', '작성자', '연락처', '첨부사진', '비공개여부',
            'PIN', '처리상태', '관리소답변', '담당자', '접수일시',
            '처리일시', 'IP주소'
          ]]
        }
      });
    }

    const now = new Date();
    const kstDate = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const timestampStr = kstDate.toISOString().replace('T', ' ').substring(0, 19);
    const datePart = timestampStr.slice(0, 10).replace(/-/g, '');

    const getRows = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!A2:A`
    });
    const existingIds = (getRows.data.values || []).map(r => r[0] || '');
    const todayPrefix = `MW-${datePart}-`;
    const todayCount = existingIds.filter(id => id.startsWith(todayPrefix)).length + 1;
    const receiptId = `${todayPrefix}${String(todayCount).padStart(3, '0')}`;

    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'Unknown IP';
    const safePhotos = Array.isArray(photos) ? photos.slice(0, 3) : [];
    const photosJson = JSON.stringify(safePhotos);

    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TITLE}!A2`,
      valueInputOption: 'RAW',
      resource: {
        values: [[
          receiptId,
          String(category).trim(),
          String(title).trim(),
          String(content).trim(),
          String(location).trim(),
          String(unitNo).trim(),
          String(author).trim(),
          String(phone).trim(),
          photosJson,
          isPrivate ? 'Y' : 'N',
          String(pin).trim(),
          '접수대기',
          '',
          '',
          timestampStr,
          timestampStr,
          clientIp
        ]]
      }
    });

    return res.status(200).json({ success: true, id: receiptId, createdAt: timestampStr });
  } catch (error) {
    console.error('API Error in save-minwon:', error);
    return res.status(500).json({ success: false, message: error.toString() });
  }
}

module.exports = handler;

