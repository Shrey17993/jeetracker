/* Runtime checks for the NTA mock-template validation and Must-do allocations. */
const fs = require('fs');
const html = fs.readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
function extractFunction(name) {
  const marker = `function ${name}(`;
  const start = html.indexOf(marker);
  if (start < 0) throw new Error(`Missing ${name}`);
  const open = html.indexOf('{', start);
  let depth = 1, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open + 1; i < html.length; i++) {
    const c = html[i], n = html[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && n === '/') { lineComment = true; i++; continue; }
    if (c === '/' && n === '*') { blockComment = true; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  throw new Error(`Could not parse function ${name}`);
}
const names = ['examQuestionSetTemplate', 'validateExamSet', 'examIsCorrect', 'coreMustDoQuestions'];
const src = names.map(extractFunction).join('\n') + '\nconst uid=()=>"smoke-test";\n';
eval(src);
const template = examQuestionSetTemplate();
if (template.questions.length !== 75) throw new Error('Template must have 75 questions');
for (const q of template.questions) {
  q.chapter = 'Smoke chapter'; q.prompt = 'Sample question';
  if (q.type === 'mcq') { q.options = ['A', 'B', 'C', 'D']; q.answer = 'A'; }
  else q.answer = '1';
}
const clean = validateExamSet(template);
for (const subject of ['Physics', 'Chemistry', 'Maths']) {
  const rows = clean.questions.filter(q => q.subject === subject);
  if (rows.length !== 25 || rows.filter(q => q.type === 'mcq').length !== 20 || rows.filter(q => q.type === 'numerical').length !== 5)
    throw new Error(`${subject}: expected 20 MCQ + 5 numerical questions`);
}
if (!examIsCorrect({ type: 'numerical', answer: '3' }, '3')) throw new Error('Integer exact match failed');
if (examIsCorrect({ type: 'numerical', answer: '3' }, '4')) throw new Error('Incorrect numerical response accepted');
if (examIsCorrect({ type: 'numerical', answer: '3' }, '3.5')) throw new Error('Non-integer numerical response accepted');
const sample = Array.from({ length: 20 }, (_, i) => ({ id: String(i) }));
for (const [year, expected] of [['2025', 4], ['2021', 3], ['2020', 2], ['2019', 1]]) {
  if (coreMustDoQuestions(sample, year).length !== expected) throw new Error(`${year} Must-do allocation failed`);
}
console.log('ACADEMIC LOGIC CHECK PASSED — 75 questions, 20+5 per subject, integer marking, 4/3/2/1 PYQ allocation');
