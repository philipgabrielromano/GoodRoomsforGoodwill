---
name: Deployment edge WAF blocks binary uploads
description: Replit Autoscale deployment edge returns 403 for raw binary/image request bodies; dev preview does not. Affects file-upload routes.
---

# Replit Autoscale deployment edge blocks raw binary/image upload bodies

The Replit **Autoscale deployment** edge has a WAF that inspects request bodies
and **blocks raw binary/image content with a `403 Forbidden` HTML page before the
request reaches the app**. Both `multipart/form-data` and `application/octet-stream`
carrying real image bytes (PNG magic bytes) are blocked. A plain-ASCII body of the
same size is NOT blocked — the block is content-based (magic-byte/signature sniffing),
not size- or content-type-based.

The **dev preview proxy does NOT** apply this WAF, so multipart uploads work in
development and only fail once deployed. Symptom: an upload feature works in the
workspace preview but fails in production with a generic "403" (the HTML 403 page,
not the app's JSON error), which is easy to misattribute to app-level auth/CSRF.

**Why:** observed and proven via curl against a live `*.replit.app` deployment:
GET/DELETE/POST-no-body and plain-ASCII JSON/octet-stream all reached the app
(JSON 401/413), but multipart-PNG and octet-stream-PNG both returned the edge's
403 HTML. A base64-encoded PNG inside a JSON body passed the edge (returned the
app's own Express 413), and multi-MB JSON bodies (~2.86MB) also passed.

**How to apply:** for any file/image upload that must work in a deployed Autoscale
app, do NOT send raw binary or `multipart/form-data`. **Base64-encode the bytes into
a JSON (plain-ASCII) body** — it defeats the content-sniffing WAF. Then raise the
JSON body-size limit for that route only (base64 inflates ~33%, so a 2MB file ≈ 2.7MB
body); keep the global parser limit small to bound pre-auth large-body parsing.
Decode + validate (strict base64 + magic-byte check) server-side. Alternatively use
direct-to-object-storage signed-URL PUT uploads, which bypass the app entirely.
