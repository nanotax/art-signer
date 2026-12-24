# Art Signer

Sign your artwork so that copies, resized pictures and scans of prints can be traced back to you, and check any picture against an artist's signatures. Runs in your browser: no server, no uploads, no build step.

Open `index.html` from a local web server, or try it at https://www.vladart.com/tools/art-signer/

## How it works

- **Sign.** The tool records how the artwork looks (a 255-bit fingerprint), its title, year, edition and your name, plus the exact file's SHA-256, and signs that record. Signatures collect in one `signatures.json` that you publish on your website.
- **Check.** Drop in any picture. If it is the exact signed file, it says so. Otherwise it compares the picture's fingerprint with the signed ones, trying small shifts, borders, tilts and quarter turns, so a resized copy or a scan of a print still matches.
- **Two signatures on every record.** ML-DSA-65, the post-quantum signature standardised by NIST in FIPS 204, and Ed25519. A record counts only if both verify. The key's ID is a hash of both public keys and is part of what is signed, so neither half can be swapped.
- **Your key** is a file on your computer. The private half is locked with your passphrase (PBKDF2-SHA256, 600,000 rounds, AES-256-GCM). Lose the file or the passphrase and you can no longer sign as the same identity.

Links of the form `.../art-signer/#list=<address of signatures.json>&id=<record code>` open the tool with that list loaded and that artwork shown; this is what a QR code on a print or certificate should carry. A link with only `#id=<record code>` uses the list at `/data/signatures.json` on the website the tool is hosted on, which keeps QR codes small. `lib/qr.js` makes the QR codes.

## What it can't do

- It shows that the artist signed an artwork that **looks like** this one. It cannot tell an authorised print from a copy of it; a numbered edition in the signed record plus the artist's own records does that.
- Matching is a likeness threshold, not a mathematical proof. A deliberately similar picture could match; a heavily cropped, recoloured or skewed picture may not.
- A signature only means something if you know the key belongs to the artist. Compare the key ID with the one the artist publishes, or load their list from their own website.
- A published list must be served over https and allow other sites to read it (GitHub Pages does).

## Files

- `lib/sign.js`: keys, records, lists (browser and Node).
- `lib/fingerprint.js`: the fingerprint and the matching search (pure maths).
- `lib/qr.js`: a small QR code maker (byte mode, level M, up to 180 bytes).
- `lib/picture.js`, `app.js`: the page.
- `vendor/noble/`: the parts of [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum), [@noble/curves](https://github.com/paulmillr/noble-curves) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (MIT, by Paul Miller) that the tool uses. Versions and checksums are in `vendor/noble/FILES.txt`; `scripts/vendor.mjs` reproduces the folder from the npm packages. The only change is rewriting package imports to relative paths.

## Test

    node --test tests/*.mjs

## License

MIT
