# Apex Shift Log Helper

A Chrome extension that helps concierges write shift logs faster. Typing
`;;` in any text box opens a popup with role → reason dropdowns, one-click
chips (Begin shift, Site tour, Night lockup…), and shift task tracking.

## Three builds

This repo holds one build per building. They are separate extensions —
install whichever you need.

| Building | Folder | Extension name in Chrome |
| --- | --- | --- |
| ORA | repo root | Apex Shift Log Helper (ORA) |
| Benjamin | `benjamin/` | Apex Shift Log Helper (Benjamin) |
| VIA | `via/` | Apex Shift Log Helper (VIA) |

### Installing

1. `chrome://extensions` → turn on **Developer mode** (top right)
2. **Load unpacked** → pick the repo root for ORA, or the `benjamin/` or
   `via/` folder
3. Reload the tab you write logs in

The other builds' folders sit inside the ORA build. Chrome ignores them —
only files the manifest names get loaded — so they cost nothing but disk.
If you ever zip the root folder for the Chrome Web Store, delete
`benjamin/` and `via/` from the zip first: a second `manifest.json` inside
the package will be rejected.

### Running more than one at once

Every build triggers on `;;`, so if you install more than one in the same
Chrome profile, **a popup opens for each of them on every trigger**. Pick
one:

- Keep only the building you're working at enabled in `chrome://extensions`
  (the toggle is enough — no need to remove it), or
- Change a build's trigger: `src/config/triggers.js`, the
  `TRIGGER_SEQUENCE` line. `;;;` or `,,` both work.

Shift state — tasks, items out, the badge — is stored per extension, so
they never mix.

## What's different between the builds

Only the config, the manifest and each build's own docs. Everything the
extension runs on is byte-identical:

- **`manifest.json`** — the name and description
- **`src/config/franklin-helper.js`** — the site profile
- **`docs/`** — the staff manual and its screenshots, one per building

Inside the config, the building-specific parts are:

| What | Where |
| --- | --- |
| Building name in the log header | `SITE_NAME`, top of the file |
| Site tour walk route | `SITE_TOUR_AREAS`, near the bottom |
| The manual the Guide button opens | `MANUAL_URL`, top of the file |
| Which roles and reasons exist | the role list — see below |

ORA's reasons have been through a round of real-use corrections that
Benjamin and VIA have not, so the three configs no longer share wording
reason-for-reason. On top of the roles they have in common,

| Build | Roles | Reasons | Tour | Extra |
| --- | --- | --- | --- | --- |
| ORA | 13 | 61 | 20 areas, 4 floors | a Pilgrim Parking role |
| Benjamin | 12 | 60 | 17 areas, 3 groups | loading-dock reasons |
| VIA | 12 | 60 | 21 areas, 6 groups | loading-dock reasons |

**Benjamin and VIA are identical apart from `SITE_NAME`, `MANUAL_URL` and
the walk route** — VIA simply has more amenities, over more floors.

Two more things worth checking when you set up another building — they're
shared everywhere but are written in ORA's words:

- **Night lockup** chip: "resident vestibule and inner vestibule"
- **Desk organized** chip: "dog treats and mints by the desk"

Also shared, so change them in both if a building differs: `SHIFTS`
(7am-3pm / 3pm-11pm / 11pm-7am) and `SHIFT_SECTIONS` (the six trailing log
headings).

## The reference pages

Two per build, opened by the **Guide** and **Site info** links along the
bottom of the popup. The Guide is how to use the extension; Site info is
the building and the policies that apply at it.

**They ship inside the extension.** `MANUAL_URL` and `SITE_INFO_URL` at
the top of that build's `franklin-helper.js` are paths — `docs/manual.html`
and `docs/site-info.html` — resolved against the extension itself, so the
pages open with no account, no network and nothing hosted elsewhere. Set
one to a full `https://` URL to point at a hosted copy instead, or to an
empty string to hide that link.

Opening them from a page needs `docs/*` in the manifest's
`web_accessible_resources`, which is why it is there.

**The site info pages do not carry everything.** Where something is
missing they say so and point at the Connecteam knowledge base, which is
the source of truth — the pages are a shortcut, not a replacement. Those
notes are written for the concierge reading the page, not as a to-do
list, so adding the missing policy means replacing the note rather than
filling in a blank. `docs/site-info.html` is written by hand, so it has
no `.src` twin.

`docs/manual.src.html` is the one to edit — it keeps `{{IMG:name}}` tokens
so it stays readable and diffable. `docs/manual.html` is the built copy
with the PNGs inlined as data URIs, and that is what gets published.
Screenshots in `docs/screenshots/` are captured from the running popup,
not mocked up, so they show each building's own areas and chips.

## The package room audit

ORA only, opened by the **Audit** link beside Guide and Site info. It
checks every package Elevated OS says is on the shelves against what is
actually there, which is the overnight job the site policy calls the night
audit. `AUDIT_URL` is empty in the Benjamin and VIA configs, so neither
shows the link.

It runs across two devices, because counting is done walking the room:

| | |
|---|---|
| `docs/audit.html` | the desk. Reads the export, draws the hand-off code, takes the result back, prints the sheet. |
| `docs/audit/walk.html` | the phone. The 20 sections in walking order, the unit grids, the carrier picker, the comparison. |

**The export never leaves the machine.** It carries resident names, so it
is parsed in the page and held in `chrome.storage.local` until the audit
is filed or a day passes. What travels to the phone is unit numbers and
carriers, with no names attached.

**Carriers are matched, not just counts.** Tapping a unit asks which
carrier the parcel is before it counts, so the audit can tell "two parcels
for 1130" from "two parcels for 1130, one of them FedEx". Per unit, the
carriers that agree are confirmed first, newest first, so a short unit
leaves its longest-standing row over. Whatever is left on both sides is
paired and reported as **a carrier to change, not a deletion and a
re-entry**: deleting would reset the package's check-in date, which is the
only thing telling anyone what has been sitting there a fortnight. Only
then does anything come off or go on.

Two deliberate silences, both there to stop the sheet filling with noise
nobody will read:

- A parcel recorded as **Other** never overrules a named carrier. "Other"
  means the walker could not tell, and an unmarked box should not turn a
  real Amazon row into a placeholder. The count still counts.
- A row whose carrier column the export left **blank** produces an edit
  that fills it in rather than one that changes it, and the sheet says
  "set to FedEx" rather than "to FedEx".

`docs/audit/couriers.js` holds the six carriers and the matching rule. The
phone works the comparison out at the end of the walk and the desk works
it out again from the typed code, so both import that one function: if
they ever disagreed, the printed sheet would not say what the walker was
shown and there would be no way to tell which was right.

**The walk is blind on purpose.** Neither screen shows an expected count
before the walk is finished, because a concierge who can see the target is
being invited to make the numbers agree rather than to count the shelf.
The counts lock when the walk is finished.

**`PACKAGE_ROOM` in `franklin-helper.js` is the room.** Floors with their
last unit number, and sections in the order someone walks them. A section
of kind `floor` opens that floor's grid; one of kind `anyFloor` is a place
where a package for any unit can turn up, so it offers the floor cards
first. Bringing the audit to another building means describing its room
the same way and pointing `AUDIT_URL` at the page.

### Hosting the walking page

**This is the one step that is not just installing the extension.** A
phone cannot open a `chrome-extension://` page, so `docs/audit/walk.html`
has to sit at an `https://` address. Run

```
./tools/build-walk-host.sh
```

which assembles the five files it needs into `build/walk-host/`, with
`walk.html` renamed `index.html` so the folder answers at its own address:

```
index.html
payload.js
couriers.js
qr.js
vendor/qrcode-generator.js
```

Copy that folder's contents to the host, then set `WALK_URL` in
`src/config/franklin-helper.js` to the address it answers at. Until it is
set, the audit page says so rather than drawing a code that goes nowhere.

#### On Firebase, under the entrix-30a48 project

entrixadmin.com is Firebase Hosting serving a Vite build, in the Firebase
project `entrix-30a48`. Note that the Expo app in `EntrixReactNative/`
shares that project for Cloud Functions but is **not** what serves the
site: its `firebase.json` has no `hosting` block. The Vite source lives
somewhere else.

**As a path on the existing site.** Needs the Vite project. The folder
goes in its `public/walk/`, and the build copies it to `dist/walk/`
untouched:

```
cp -r build/walk-host/. <vite project>/public/walk/
cd <vite project> && npm run build && firebase deploy --only hosting
```

The site rewrites every unmatched path to its own `index.html`, which looks
like it would swallow `/walk/`, but Firebase serves a real file before it
considers a rewrite, so the walking page wins and the admin app is left
alone. Then `WALK_URL` is `https://entrixadmin.com/walk/`, trailing slash
included, because the page loads its two modules by relative path.

**As its own Hosting site.** Needs no source at all, and cannot disturb
entrixadmin.com. Add a site named `ora-walk` to the same project, then
deploy from `build/`, where the script leaves a ready `firebase.json` and
`.firebaserc` beside the folder:

```
cd build && firebase deploy --only hosting:ora-walk
```

Then `WALK_URL` is `https://ora-walk.web.app/`.

Either way, re-run the build script and redeploy after any change to
`walk.html`, `payload.js`, `couriers.js` or `qr.js`. Nothing else in the
extension needs the host.

**The two halves have to match.** The link the desk draws carries a format
version, and the walking page refuses one it does not know rather than
guessing at it. So a change to what moves between them means deploying the
page and reloading the extension together; until both are done the phone
says the link was made by a different version, which is the check working
rather than a fault.

**Nothing about any building goes on that host.** The floors, the unit
ranges, the section names and the counts all travel in the part of the
link after the `#`, which browsers never send to a server. The hosted page
is a generic renderer and is useless to anyone who opens it without a
link.

### Getting the result back

Three ways, because the laptop sits shut under the monitor:

- **The typed code** (the default) carries the differences only, so it is
  short enough to type: `A7X2 1130-3 0219-1 K7M`. The last three
  characters are a checksum, and the first four tie it to that night's
  audit, so neither a slip of the finger nor yesterday's code gets in.
- **The webcam**, if someone opens the lid.
- **A file**, saved on the phone as text or as a picture of a code and
  sent over Connecteam or email. Both carry the whole walk section by
  section, which the typed code cannot, so the printed sheet can also say
  where each package was found.

`docs/audit/vendor/` holds the QR encoder (MIT) and decoder (Apache-2.0)
verbatim, with their licences. The decoder is only pulled in when a scan
or a photo needs it.

## Copying a fix to the other builds

Because nothing outside the config, the manifest and `docs/` diverges,
any fix elsewhere can be copied straight across:

```sh
# from the repo root — copies every shared file into the other builds
for f in $(git ls-files | grep -vE '^(benjamin|via|docs)/' \
    | grep -vE '^(manifest\.json|SNIPPETS\.md|README\.md|\.gitignore)$' \
    | grep -v '^src/config/franklin-helper\.js$'); do
  for b in benjamin via; do cp "$f" "$b/$f"; done
done
```

Then check nothing unexpected drifted:

```sh
for b in benjamin via; do
  for f in $(git ls-files | grep -vE '^(benjamin|via)/'); do
    [ -f "$b/$f" ] && { cmp -s "$f" "$b/$f" || echo "$b DIFFERS: $f"; }
  done
done
```

Only `manifest.json`, `src/config/franklin-helper.js`, `SNIPPETS.md` and
everything under `docs/` should show up.

If you changed a role or reason template, regenerate the reference doc for
that build:

```sh
node generate-snippets-doc.mjs                    # ORA
(cd benjamin && node generate-snippets-doc.mjs)   # Benjamin
(cd via && node generate-snippets-doc.mjs)        # VIA
```

`SNIPPETS.md` lists every role and reason with a blank and a filled
example, so you can review the wording without opening the popup.

## Layout

```
manifest.json                     extension manifest
generate-snippets-doc.mjs         writes SNIPPETS.md from the config
SNIPPETS.md                       every sentence template, rendered
src/config/franklin-helper.js     roles, reasons, chips, site profile
src/config/form-schema.js         turns the config into popup form state
src/config/triggers.js            the ;; trigger sequence
src/background/service-worker.js  overdue-task badge and notifications
src/content/main.js               content-script entry
src/content/detector/             watches for the trigger being typed
src/content/popup/                the popup: view, controller, styles
src/content/inserter/             writes the sentence into the page
src/content/positioning/          finds the caret on screen
src/content/sentence-builder.js   templates → the final sentence
src/content/shift-state.js        shift, tasks, and items lent out
src/shared/editable.js            input / textarea / contenteditable
docs/manual.src.html              the staff manual, with {{IMG:…}} tokens
docs/manual.html                  built manual, images inlined — published
docs/site-info.html               building, policies, contacts — published
docs/screenshots/                 captured from the running popup
docs/audit.html                   the desk half of the package room audit
docs/audit/app.js                 its screens: export, hand-off, result
docs/audit/walk.html              the phone half — goes on a static host
docs/audit/csv.js                 reads the Elevated OS package export
docs/audit/payload.js             what moves between desk and phone
docs/audit/compare.js             shelves against the system, carrier by carrier
docs/audit/couriers.js            the six carriers and the matching rule
docs/audit/report.js              the printable sheet
docs/audit/qr.js                  QR in and out, over the vendored pair
docs/audit/vendor/                qrcode-generator (MIT), jsQR (Apache-2.0)
tools/build-walk-host.sh          packs the phone half for the static host
```
