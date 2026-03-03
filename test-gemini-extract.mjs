import fs from 'fs';
const env = fs.readFileSync('.env.local', 'utf8');
const apiKey = env.match(/GOOGLE_GEMINI_API_KEY=(.*)/)[1].trim();

const userMessage = "I am looking for a 4 bedroom apartment in New York City. Budget is 1 million.";
const history = [
  { role: 'user', content: 'What are you looking for?' },
  { role: 'model', content: 'I am here to help you.' }
];

const instructions = 'You are a preference extraction assistant for a real estate decision app.\n' +
    'Given the following conversation between a user and an assistant, ' +
    'identify ONLY stable, long-term user preferences relevant to real estate decisions.\n' +
    'Examples: time_horizon, budget, target_location, property_type, risk_tolerance.\n' +
    'Return a pure JSON object with this exact shape and nothing else:\n' +
    '{ "preferences": [ { "key": "time_horizon", "value": "5 years" } ] }\n' +
    'Only include keys that are clearly stated or strongly implied by the user.\n' +
    'If there are none, return { "preferences": [] }.';

const contents = [];
for (const msg of history) {
  contents.push({
    role: msg.role === 'user' ? 'user' : 'model',
    parts: [{ text: msg.content }],
  })
}
contents.push({
  role: 'user',
  parts: [{ text: userMessage }],
})

try {
const response = await fetch(
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(apiKey),
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents,
      generationConfig: { temperature: 0.1 },
    }),
  }
);

console.log("STATUS:", response.status);
const text = await response.text();
console.log("RESPONSE:", text);
} catch (e) { console.error(e) }
