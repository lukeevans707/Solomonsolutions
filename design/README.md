# SRCA UI design

These are the chosen designs for three screens from the team sketch. They are for the Tuesday FigJam "Design" section and the build.

| Screen | Audience | Format | File |
|---|---|---|---|
| About (3 pillars) | Donors, partners | Desktop | `screens/srca-about.png` |
| Admin Events | Staff (admin/editor/viewer) | Desktop | `screens/srca-admin.png` |
| Field Agent Portal | Field officers, offline PWA | Phone (390px) | `screens/srca-field-mobile.png` |

`screens/srca-field-desktop.png` is a desktop version of the field portal, for reference.

`prototype/index.html` is the clickable HTML/CSS source for all three screens. Open it in a browser and resize it below 600px to see the phone layout of the field portal.

## Design tokens

| Token | Value | Use |
|---|---|---|
| Flag blue | `#1b3a8c` | Primary buttons, links, active states |
| Navy | `#0f2557` | Hero band, staff and field app top bars |
| Sun | `#f2c230` | Donate button, current-page underline, focus ring |
| Reef green | `#1e7b45` | "Synced" status, success |
| Ink | `#18202f` | Body text |
| Mist | `#eef2f8` | Soft panels |
| Warning | `#8a4b00` on `#fdf0d5` | "Needs review", offline banner |

- **Colours:** they come from SRCA's own logo, which uses the Solomon Islands flag colours. The diagonal flag stripe under each header is the one signature detail.
- **Font:** Atkinson Hyperlegible (400 and 700). It was designed by the Braille Institute for low-vision readers, which supports WCAG 2.2 AA.
- **Status:** every status chip shows an icon and text, never colour alone.
- **Tap targets:** at least 44px, so they meet WCAG 2.2 target size.

## Performance (under the 1 MB page budget)

- Photos are compressed WebP. The About page's images total about 330 KB.
- Admin and field thumbnails are under 15 KB each.
- The field app resizes photos on the phone before upload, so it uses less data on slow 3G.

The pillar figures (977 students, 105 WASH stations, 110 local staff) come from SRCA's kickoff deck. Record names and staff names are sample data.
