const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const rootDir = __dirname;
const logoPath = path.join(rootDir, "assets", "logo.png");
const uploadsDir = path.join(rootDir, "uploads");
const dataPath = path.join(rootDir, "feed-data.json");

const defaultData = {
  followers: 0,
  following: false,
  reports: [],
  posts: [
    {
      id: 1,
      type: "reel",
      title: "N.A. Reels Launch Reel",
      mediaUrl: "",
      mediaType: "",
      likes: 0,
      shares: 0,
      comments: []
    }
  ]
};

function ensureFolders() {
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(path.dirname(logoPath), { recursive: true });
}

function readData() {
  ensureFolders();

  if (!fs.existsSync(dataPath)) {
    fs.writeFileSync(dataPath, JSON.stringify(defaultData, null, 2));
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath, "utf8"));

    if (!Array.isArray(parsed.posts)) parsed.posts = [];
    if (!Array.isArray(parsed.reports)) parsed.reports = [];
    if (typeof parsed.followers !== "number") parsed.followers = 0;
    if (typeof parsed.following !== "boolean") parsed.following = false;

    return parsed;
  } catch (error) {
    return JSON.parse(JSON.stringify(defaultData));
  }
}

function writeData(data) {
  fs.writeFileSync(dataPath, JSON.stringify(data, null, 2));
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".3gp": "video/3gpp"
  };

  return map[ext] || "application/octet-stream";
}

function sendJson(res, status, obj) {
  if (res.headersSent || res.destroyed) return;

  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8"
  });

  res.end(JSON.stringify(obj));
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let finished = false;

    req.on("data", chunk => {
      if (finished) return;

      totalBytes += chunk.length;

      if (totalBytes > maxBytes) {
        finished = true;
        reject(new Error("Request is too large"));
        req.resume();
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      if (finished) return;

      finished = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", error => {
      if (finished) return;

      finished = true;
      reject(error);
    });
  });
}

const server = http.createServer(async (req, res) => {
  const cleanUrl = (req.url || "/").split("?")[0];

  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      });
      return res.end();
    }

    if (cleanUrl === "/manifest.json" && req.method === "GET") {
      const manifest = {
        name: "N.A. Reels",
        short_name: "N.A. Reels",
        description: "Upload and watch reels, videos, and photos.",
        start_url: "/",
        display: "standalone",
        background_color: "#000000",
        theme_color: "#000000",
        icons: [
          {
            src: "/logo.png",
            sizes: "192x192",
            type: "image/png"
          },
          {
            src: "/logo.png",
            sizes: "512x512",
            type: "image/png"
          }
        ]
      };

      res.writeHead(200, {
        "Content-Type": "application/manifest+json"
      });

      return res.end(JSON.stringify(manifest));
    }

    if (cleanUrl === "/logo.png" && req.method === "GET") {
      if (!fs.existsSync(logoPath)) {
        res.writeHead(404);
        return res.end("Logo not found");
      }

      res.writeHead(200, {
        "Content-Type": "image/png"
      });

      return fs.createReadStream(logoPath).pipe(res);
    }

    if (cleanUrl.startsWith("/uploads/") && req.method === "GET") {
      const safeName = path.basename(cleanUrl);
      const filePath = path.join(uploadsDir, safeName);

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404);
        return res.end("File not found");
      }

      res.writeHead(200, {
        "Content-Type": getMimeType(filePath),
        "X-Content-Type-Options": "nosniff"
      });

      return fs.createReadStream(filePath).pipe(res);
    }

    if (cleanUrl === "/api/feed" && req.method === "GET") {
      return sendJson(res, 200, readData());
    }

    if (cleanUrl === "/api/upload" && req.method === "POST") {
      const raw = await readRequestBody(req, 125 * 1024 * 1024);
      const payload = JSON.parse(raw || "{}");

      const title = String(
        payload.title || "N.A. Reels Post"
      ).trim().slice(0, 140);

      const type = ["reel", "video", "photo"].includes(payload.type)
        ? payload.type
        : "reel";

      const fileName = String(payload.fileName || "upload.bin");
      const base64Data = String(payload.base64Data || "");

      if (!base64Data.includes(",")) {
        return sendJson(res, 400, {
          error: "Invalid file data"
        });
      }

      const [meta, b64] = base64Data.split(",", 2);
      const mimeMatch = meta.match(/^data:([^;]+);base64$/);
      const mime = mimeMatch ? mimeMatch[1].toLowerCase() : "";

      const allowedTypes = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
        "video/3gpp": ".3gp"
      };

      const extFromMime = allowedTypes[mime];

      if (!extFromMime) {
        return sendJson(res, 400, {
          error: "Unsupported file type"
        });
      }

      if (!b64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
        return sendJson(res, 400, {
          error: "Invalid base64 file data"
        });
      }

      const fileBuffer = Buffer.from(b64, "base64");

      if (!fileBuffer.length || fileBuffer.length > 90 * 1024 * 1024) {
        return sendJson(res, 400, {
          error: "File size is too large or empty"
        });
      }

      ensureFolders();

      const savedName =
        Date.now() +
        "-" +
        Math.random().toString(36).slice(2, 8) +
        extFromMime;

      const outPath = path.join(uploadsDir, savedName);

      fs.writeFileSync(outPath, fileBuffer);

      const data = readData();

      const nextId =
        data.posts.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0) + 1;

      const newPost = {
        id: nextId,
        type,
        title,
        mediaUrl: "/uploads/" + savedName,
        mediaType: mime.startsWith("video/") ? "video" : "image",
        likes: 0,
        shares: 0,
        comments: []
      };

      data.posts.unshift(newPost);
      writeData(data);

      return sendJson(res, 200, {
        ok: true,
        post: newPost,
        data
      });
    }

    if (req.method === "POST" && cleanUrl.startsWith("/api/")) {
      const raw = await readRequestBody(req, 1024 * 1024);
      const data = readData();

      let payload = {};

      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch (error) {
        return sendJson(res, 400, {
          error: "Invalid JSON data"
        });
      }

      if (cleanUrl === "/api/follow") {
        data.following = !data.following;
        data.followers += data.following ? 1 : -1;

        if (data.followers < 0) data.followers = 0;

        writeData(data);
        return sendJson(res, 200, data);
      }

      const postId = Number(
        payload.postId || (data.posts[0] && data.posts[0].id) || 1
      );

      const post = data.posts.find(p => p.id === postId);

      if (!post) {
        return sendJson(res, 404, {
          error: "Post not found"
        });
      }

      if (cleanUrl === "/api/like") {
        post.likes += 1;
      } else if (cleanUrl === "/api/share") {
        post.shares += 1;
      } else if (cleanUrl === "/api/comment") {
        const commentText = String(payload.text || "").trim();

        if (!commentText) {
          return sendJson(res, 400, {
            error: "Comment cannot be empty"
          });
        }

        post.comments.push({
          text: commentText.slice(0, 240),
          at: new Date().toISOString()
        });
      } else if (cleanUrl === "/api/report") {
        data.reports.push({
          postId,
          reason: String(payload.reason || "Spam/Policy").slice(0, 140),
          at: new Date().toISOString()
        });
      } else {
        return sendJson(res, 404, {
          error: "API route not found"
        });
      }

      writeData(data);
      return sendJson(res, 200, data);
    }

    if (req.method !== "GET") {
      return sendJson(res, 404, {
        error: "Not found"
      });
    }

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8"
    });

    res.end(`
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="theme-color" content="#000000">
        <link rel="manifest" href="/manifest.json">
        <title>N.A. Reels</title>
        <style>
          body{font-family:sans-serif;background:#111;color:#fff;margin:0;padding:16px;}
          .top{display:flex;align-items:center;justify-content:space-between;gap:12px;}
          .brand{display:flex;align-items:center;gap:10px;}
          .card{background:#1c1c1e;border-radius:14px;padding:16px;margin-top:16px;}
          .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
          button,select{background:#2c2c2e;color:#fff;border:0;padding:10px 14px;border-radius:10px;font-size:14px;}
          input{flex:1;min-width:160px;padding:10px;border-radius:10px;border:0;background:#2c2c2e;color:#fff;}
          .comment{background:#262629;padding:8px 10px;border-radius:8px;margin-top:8px;font-size:14px;}
          .media{width:100%;max-height:380px;object-fit:cover;border-radius:12px;margin-top:10px;background:#000;}
          .badge{display:inline-block;background:#2c2c2e;padding:4px 8px;border-radius:8px;font-size:12px;margin-bottom:8px;text-transform:uppercase;}
          #status{font-size:13px;color:#4da6ff;margin-top:8px;}
        </style>
      </head>
      <body>
        <div class="top">
          <div class="brand">
            <img src="/logo.png" alt="N.A. Reels" style="width:48px;height:48px;border-radius:10px;">
            <div>
              <h2 style="margin:0;">N.A. Reels</h2>
              <small id="followMeta">Followers: 0 • Reports: 0</small>
            </div>
          </div>
          <button id="followBtn" onclick="followToggle()">Follow</button>
        </div>

        <div class="card">
          <h3 style="margin:0;">Upload Reel / Video / Photo</h3>
          <div class="row">
            <input id="titleInput" placeholder="Caption / Title...">
            <select id="typeInput">
              <option value="reel">Reel</option>
              <option value="video">Video</option>
              <option value="photo">Photo</option>
            </select>
          </div>
          <div class="row">
            <input id="fileInput" type="file" accept="image/*,video/*">
            <button onclick="uploadPost()">Upload</button>
          </div>
          <div id="status"></div>
        </div>

        <div id="feed"></div>

        <script>
          function esc(s) {
            return String(s || '').replace(/[&<>"']/g, m => ({
              '&':'&amp;',
              '<':'&lt;',
              '>':'&gt;',
              '"':'&quot;',
              "'":'&#39;'
            }[m]));
          }

          async function loadFeed() {
            try {
              const res = await fetch('/api/feed');

              if (!res.ok) throw new Error('Feed request failed');

              const d = await res.json();

              document.getElementById('followMeta').textContent =
                'Followers: ' + d.followers + ' • Reports: ' + d.reports.length;

              document.getElementById('followBtn').textContent =
                d.following ? 'Following' : 'Follow';

              const feed = document.getElementById('feed');

              feed.innerHTML = d.posts.map(p => {
                let mediaHtml = '';

                if (p.mediaUrl) {
                  mediaHtml = p.mediaType === 'video'
                    ? '<video class="media" src="' + esc(p.mediaUrl) + '" controls playsinline></video>'
                    : '<img class="media" src="' + esc(p.mediaUrl) + '" alt="' + esc(p.title) + '">';
                }

                const commentsHtml = (p.comments || [])
                  .map(c => '<div class="comment">' + esc(c.text) + '</div>')
                  .join('');

                return (
                  '<div class="card">' +
                    '<span class="badge">' + esc(p.type || 'reel') + '</span>' +
                    '<h3 style="margin:0;">' + esc(p.title) + '</h3>' +
                    mediaHtml +
                    '<div class="row">' +
                      '<button onclick="postAction(\\'/api/like\\', ' + p.id + ')">Like (' + p.likes + ')</button>' +
                      '<button onclick="postAction(\\'/api/share\\', ' + p.id + ')">Share (' + p.shares + ')</button>' +
                      '<button onclick="reportPost(' + p.id + ')">Report</button>' +
                    '</div>' +
                    '<div class="row">' +
                      '<input id="c-' + p.id + '" placeholder="Write a comment...">' +
                      '<button onclick="sendComment(' + p.id + ')">Comment</button>' +
                    '</div>' +
                    commentsHtml +
                  '</div>'
                );
              }).join('');
            } catch (error) {
              document.getElementById('feed').textContent =
                'Could not load posts. Please refresh the page.';
            }
          }

          async function postAction(url, postId, extra) {
            try {
              const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.assign({ postId }, extra || {}))
              });

              if (!res.ok) {
                alert('Action failed. Please try again.');
                return;
              }

              loadFeed();
            } catch (error) {
              alert('Network error. Please try again.');
            }
          }

          function followToggle() {
            postAction('/api/follow', 0);
          }

          function sendComment(postId) {
            const el = document.getElementById('c-' + postId);

            if (!el || !el.value.trim()) return;

            postAction('/api/comment', postId, {
              text: el.value.trim()
            });

            el.value = '';
          }

          function reportPost(postId) {
            const reason = prompt(
              'Report reason (Spam / Abuse / Copyright):',
              'Spam'
            );

            if (reason !== null) {
              postAction('/api/report', postId, { reason });
            }
          }

          function fileToDataUrl(file) {
            return new Promise((resolve, reject) => {
              const reader = new FileReader();

              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;

              reader.readAsDataURL(file);
            });
          }

          async function uploadPost() {
            const titleEl = document.getElementById('titleInput');
            const typeEl = document.getElementById('typeInput');
            const fileEl = document.getElementById('fileInput');
            const statusEl = document.getElementById('status');

            const file = fileEl.files && fileEl.files[0];

            if (!file) {
              statusEl.textContent = 'Please select an image or video first.';
              return;
            }

            if (file.size > 90 * 1024 * 1024) {
              statusEl.textContent = 'File size must be less than 90 MB.';
              return;
            }

            statusEl.textContent = 'Uploading...';

            try {
              const base64Data = await fileToDataUrl(file);

              const res = await fetch('/api/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  title: titleEl.value.trim() || file.name,
                  type: typeEl.value,
                  fileName: file.name,
                  base64Data
                })
              });

              const out = await res.json();

              if (!res.ok) {
                statusEl.textContent =
                  'Upload failed: ' + (out.error || 'Unknown error');
                return;
              }

              titleEl.value = '';
              fileEl.value = '';
              statusEl.textContent = 'Uploaded successfully!';

              loadFeed();
            } catch (error) {
              statusEl.textContent = 'Upload failed. Please try again.';
            }
          }

          loadFeed();
        </script>
      </body>
    </html>
    `);

  } catch (err) {
    console.error("Server error:", err.message);

    if (!res.headersSent && !res.destroyed) {
      const status = err.message === "Request is too large" ? 413 : 500;

      return sendJson(res, status, {
        error: status === 413
          ? "Request is too large"
          : "Server error"
      });
    }
  }
});

ensureFolders();

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    "N.A. Reels server running at http://127.0.0.1:" + PORT
  );
});
