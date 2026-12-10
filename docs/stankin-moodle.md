# ЭОС МГТУ «СТАНКИН» (`edu.stankin.ru`) — Technical Reference

- **Platform**: Moodle (СЭО 3KL)
- **Base URL**: `https://edu.stankin.ru`

## Known URL Patterns
- Dashboard / My Courses: `/my/`
- Course search: `/course/search.php?search=<q>`
- Course page: `/course/view.php?id=<id>`
- Grades: `/grade/report/user/index.php?id=<id>`
- Assignment: `/mod/assign/view.php?id=<assign_id>`
- Quiz pages (standard Moodle): `/mod/quiz/view.php`, `/mod/quiz/attempt.php`, `/mod/quiz/review.php`

## Fetching Protected Files & Images (`/pluginfile.php/...`)
Resources under `/pluginfile.php/...` require the active Moodle session cookie. Inside a Content Script on `edu.stankin.ru`, fetch them with credentials included and convert to base64:

```ts
export async function fetchAsBase64(url: string): Promise<{ mimeType: string; base64: string }> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Failed to fetch resource: ${res.status}`);
  const blob = await res.blob();
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i += 0x8000) {
    binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  }
  return {
    mimeType: blob.type || 'image/png',
    base64: btoa(binary),
  };
}
```

## Expected Moodle Question DOM Structure (to verify on real HTML)
- Question wrapper: `.que`
- Question info column: `.info`
- Question content container: `.content` / `.formulation`
- Question text: `.qtext`
- Answer options / inputs: `.answer`
- Formulas: MathJax (`script[type^="math/tex"]`, `mjx-container`, `.MathJax`) or KaTeX / TeX images (`img.texrender`)
