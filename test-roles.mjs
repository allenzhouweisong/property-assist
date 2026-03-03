import fs from 'fs';
const env = fs.readFileSync('.env.local', 'utf8');
const apiKey = env.match(/GOOGLE_GEMINI_API_KEY=(.*)/)[1].trim();

const response = await fetch(
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=' + apiKey,
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        { role: 'user', parts: [{ text: 'msg 1' }] },
        { role: 'user', parts: [{ text: 'msg 2' }] }
      ]
    })
  }
);
console.log(response.status);
console.log(await response.text());
