// Self-contained synthetic court portal, served via page.setContent() so the
// Sandbox needs NO outbound network (networkPolicy: 'deny-all'). The download
// links produce a real Blob download so file-download detection is exercised.
export const SYNTHETIC_COURT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Synthetic District Clerk Records Portal</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 40px; color: #1a202c; }
  h1 { font-size: 22px; }
  label { display: block; margin-top: 16px; font-weight: 600; }
  input { padding: 8px; width: 260px; margin-top: 6px; }
  button { margin-top: 12px; padding: 8px 16px; cursor: pointer; }
  #results { margin-top: 20px; }
  .entry { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin: 8px 0; }
  .entry a { color: #1d4ed8; }
</style>
</head>
<body>
  <h1>Brazoria County District Clerk — Synthetic Records Portal</h1>
  <p>This is a synthetic demonstration portal. No real case data.</p>
  <label for="cause">Cause number</label>
  <input id="cause" placeholder="e.g. 12345-DR" value="">
  <button id="search">Search docket</button>
  <div id="results"></div>
  <script>
    var SAMPLE = [
      { title: 'Original Petition', date: '2026-01-15', key: 'doc-001' },
      { title: 'Citation Issued', date: '2026-01-20', key: 'doc-002' },
      { title: 'Answer', date: '2026-02-10', key: 'doc-003' },
    ];
    document.getElementById('search').addEventListener('click', function () {
      var cause = document.getElementById('cause').value.trim();
      var results = document.getElementById('results');
      if (!cause) { results.innerHTML = '<p style="color:#b91c1c">Please enter a cause number.</p>'; return; }
      results.innerHTML = '<h2>Docket for ' + cause + '</h2>' + SAMPLE.map(function (e) {
        return '<div class="entry"><strong>' + e.title + '</strong> — ' + e.date +
          ' <a href="#" data-key="' + e.key + '" class="dl">Download</a></div>';
      }).join('');
    });
    document.addEventListener('click', function (e) {
      var link = e.target.closest ? e.target.closest('a.dl') : null;
      if (!link) return;
      e.preventDefault();
      var key = link.getAttribute('data-key');
      var blob = new Blob(['Synthetic document ' + key + ' — this is a synthetic test file.'], { type: 'text/plain' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = key + '.txt';
      document.body.appendChild(a); a.click();
      URL.revokeObjectURL(url);
    });
  </script>
</body>
</html>`
