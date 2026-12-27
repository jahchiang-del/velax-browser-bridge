# Velax (SolarSailDock · velax.space) — One-Pager for Investors

Version 2026-12-27 · for HKSTP Ideation / MiraclePlus / angel intros · companion to the Chinese edition

## One line

**A local authorization layer that lets any AI drive the real browser you are already logged into** — the browser never leaves the machine, and the session never leaves the device.

## Problem

Agents can read files, call APIs and run code. They still cannot touch the part of the job that lives behind a login. The three workarounds in circulation all fail a security review, not a technical one:

- **Cookie export** — full identity, unbounded, unrevocable, no attributable audit trail.
- **Datacenter headless browser** — not *your* browser: no SSO, no local extensions, different IP and fingerprint; the credential now leaves your network.
- **Per-vendor MCP servers** — N integrations with N token models; the answer to "who can drive what" changes with procurement.

None of them can answer: *which human approved this action, on which device, at what time, and what exactly did it do.*

## Solution

An MV3 extension in the user's own Edge/Chrome, plus a local bridge bound to `127.0.0.1:8787`, driven by any client that can POST JSON.

- **Lend, don't copy** — it operates the session the user already opened, with the user's permissions, and logs that it did.
- **Human-typed pairing** — a five-digit code typed by a person, 10-minute expiry, page origins rejected, no LAN exposure.
- **Revocable and attributable** — per-device tokens; optional encrypted WSS relay for teams (org token, rate limits, per-device revocation, audit of which device ran what).
- **No vendor lock** — no SDK, no model lock-in, MIT; wrappable as an MCP server in ~20 lines.
- **Deliberately no arbitrary JS execution** — the narrow command set is a security decision, not a limitation.

## Why now

- Agent capability is no longer the bottleneck; **reaching real logged-in systems is**.
- Security teams are actively refusing "hand the cookie to the model" — a design that can answer ten concrete review questions wins the room.
- Browser vendors will bundle their own agents; a neutral, local, model-agnostic layer is structurally something a large vendor won't build (support cost, liability), while being small enough for a focused team.

## Traction (verifiable, not a deck)

| Item | Status |
|---|---|
| Browser Bridge v0.6.2 | Published: MV3, 42 KB, English-only UI, MIT |
| Distribution | Edge Add-ons (0.5.2 live, 0.6.1 in review), GitHub Releases (dual packages + SHA-256), product page |
| Public technical assets | GitHub Discussions (design rationale, security review checklist), three dev.to write-ups |
| Adjacent products | VELAX SEAL (live on Microsoft Store), VELAX QA 95 (store assets prepared) |
| Longer arc | Velax.space OS with dual-chain Secure Boot and anti-quantum activation codes, one-time purchase |

No revenue claims to make yet: distribution and feedback are real, paid conversion is not. That is what this raise is for.

## Business model

- **Local mode free** — distribution and trust.
- **One-time licence** (individual / team) for relay, multi-device, audit — no subscription; a tool between you and your own machine should not meter you.
- **Enterprise**: self-hosted relay, policy and audit, per-seat one-time licence.
- Cross-sell: SEAL and QA 95 via store and site.

## Market and positioning

Reference points: browser automation (Playwright/Puppeteer), agent infrastructure (per-vendor MCP servers), RPA suites. **We do not compete on automation capability** — we supply the missing layer: real browser, real session, revocable human authorization.

Buyers: teams building internal tooling, SMBs whose agents must reach SaaS admin panels, compliance-sensitive organizations that already said no to cookie sharing.

## Team

- Founder: **Jah Chiang** — designed and shipped the entire stack solo (extension, local service, licensing/activation, site, store assets, releases).
- Hires/team/advisors: available on request.

## Raise

- Round, amount, dilution: currently in a grant/early-stage track (HKSTP Ideation, MiraclePlus). Commercial round terms available on request.
- Suggested use of funds: ① Hong Kong incorporation and first-year compliance ② enterprise relay + audit ③ one frontend/docs engineer ④ developer relations and content.

## Milestones (next 6 months)

1. 20 real teams using the bridge; 3 case studies publishable (with permission).
2. 0.6.x stable on both Edge and Chrome stores; one independent security review of the pairing model.
3. Enterprise relay (self-hosted + audit) delivered to a first paying customer.
4. Hong Kong entity incorporated; admitted to HKSTP Ideation or MiraclePlus.

## Why Hong Kong

- **HKSTP Ideation fits our stage exactly**: up to HK$100,000 seed, one year, mentorship, co-working, and nomination into HKSTP Incubation — and a team may apply now and incorporate in Hong Kong after approval (minimum two weeks, per programme terms; application windows are January, May and September, review roughly three months).
- A Hong Kong entity is the practical vehicle for international contracts and payments for a product sold in English to global customers, and it sits inside a funding ecosystem that compounds (Ideation → Incubation → later rounds).
- We have no Hong Kong company or HKID today; the plan is deliberately sequenced: demonstrate traction, apply as a team, incorporate on approval.

## Contact

- Product & downloads: https://www.velax.space/browser-bridge/
- Code: https://github.com/jahchiang-del/velax-browser-bridge
- Writing: https://dev.to/jahchiangdel
- Email: ai@velax.space (business) · support@velax.space (support and trial feedback)
