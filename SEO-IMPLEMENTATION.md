# Valley Security Service Agency · Organic search handover

**Review branch** [omega/organic-search-visibility](https://github.com/bhatsalim001-ship-it/valley-security-system1/tree/omega/organic-search-visibility) · **Base** main at `96ddb25` · **Application tested** `b91c921`

The owner confirmed **Valley Security Service Agency** as the business and **Valley Security System** as the website name. This branch prepares six public pages for indexing. The homepage now makes nine requests in the mobile lab and transfers about 82% fewer bytes. The original staff application stays behind its existing session checks.

**Release status** — Awaiting owner review. No merge, live configuration changes, Google account changes, indexing requests, directory submissions or customer messages were made. The only supported website origin in the public source, existing sitemap and canonical tags is [https://valleysecurityserviceagency.in](https://valleysecurityserviceagency.in/). The workspace proxy blocked live HTTPS and Google documentation checks with HTTP 403. This is a network restriction on the test workspace. Confirm DNS, TLS, actual domain routing, crawler responses and account ownership before launch.

## Public search intent

The query plan uses the owner's service confirmation, existing site, public firm configuration, contact information and customer journeys. It is a set of hypotheses to check in Search Console. No live keyword volumes, competitor rankings or current local pack positions were available.

| Canonical path | Customer intent and example queries | What the page provides |
| --- | --- | --- |
| `/` | Valley Security, Valley Security Service Agency, Valley Security System, Valley Security Srinagar, Valley Security Kashmir | Agency identity, service choices, office details, licence as previously published and direct call |
| `/services/security-guards` | security guard agency Srinagar, hospital security guards Kashmir, office guard services near me | Compare entrance coverage, shift handovers, relief and incident reporting |
| `/services/manpower-outsourcing` | manpower outsourcing Srinagar, institutional staffing Jammu and Kashmir, tender staffing Kashmir | Plan a staffing schedule and prepare a public tender enquiry |
| `/services/facility-management` | facility management Srinagar, housekeeping coordination Kashmir, site supervision services | Plan tasks and inspections for different spaces and weather conditions |
| `/contact` | Valley Security contact number, Shaheed Gunj security agency address | Call, email, search the address on Maps, route applicants and prepare an enquiry |
| `/verification.html` | Valley Security ID verification, guard QR card check | How to check a card and what to do if the photo or status is wrong |

The homepage and portal use genuine name variants. The website has a stable name and a distinct agency publisher. Use Search Console to measure partial names, plural forms and natural typos. Keep misspellings out of page copy. The owner confirmed no additional services. Do not promote CCTV sales or installation, biometrics, access control, repairs or equipment. There is no evidence for VSS as a trade name. No duplicate locality pages, keyword lists, invented testimonials, sales figures, social profiles or unconfirmed hours were added.

## Audit and changes implemented

The baseline was a Node/Express server, static HTML and vanilla browser JavaScript with a session-dependent homepage, a service worker and a separate authenticated staff UI. Render previously ran `npm install` and `node server.js` from main. Its automatic deploys differed from the repository's review template. No migration, authentication algorithm, role, employee record or database schema changed.

| Baseline issue | Branch behaviour |
| --- | --- |
| Two sitemap URLs and brief service cards without destination pages | Six distinct pages rendered at server startup from local templates and editorial content. Visitors can read them and follow real links without JavaScript. Existing homepage anchors still work. |
| Unconnected LocalBusiness markup and unsupported coordinate precision | One business node with Organization and LocalBusiness types, a ContactPoint, WebSite, WebPage or ContactPage, linked Service nodes, and BreadcrumbList on subpages. Stable HTTPS IDs connect entities. No unsupported coordinates, product markup, aggregate ratings or FAQ rich-result claims. |
| Generic portal title, keyword tags and a loading state before JavaScript | Unique titles, descriptions, canonicals, Open Graph and Twitter cards, accessible headings and visible instructions. The clean ID guide omits the card scripts. Query-based QR requests keep the actual verification code and remain private and non-indexable. |
| Unknown public URLs redirected to staff login | Missing public documents return 404 with navigation and noindex. Known clean aliases, case and trailing slash variants redirect permanently. The approved www host redirects to the apex for anonymous public visits in production. Explicit HTTP forwarded by one trusted proxy redirects to HTTPS. Enforce HTTPS and hostname policy at the edge too. |
| Public image responses carried noindex | Explicitly allow the public share image, logo, hero variants and favicons. A 96 px square PNG uses the existing shield. A decorative hero has empty alt text. The social image has a description and dimensions. |
| Large single JPEG, redundant font files and a render-blocking font stylesheet | Width-selected AVIF and WebP with original JPEG fallback, high fetch priority, image dimensions, inline font declarations, two critical preloads, and one URL for each variable font. The stripped-down guide avoids the icon library and app scripts. No offscreen gallery warrants lazy loading. |
| Service worker bypassed browser caching of new artwork | Version 34 lets the browser reuse allowlisted public images with HTTP caching. Navigations and sensitive responses stay outside Cache Storage. Compression, validators, responsive layout and the public offline retry remain. |
| No enquiry measurement option | Optional public verification tag and consent-gated GA4 for phone and email click intent. No external analytics requests by default. |

**Privacy and indexing** — The existing `public/robots.txt` already permits crawling and specifies the correct absolute sitemap. It was checked and retained. `public/sitemap.xml` contains only the six clean canonical URLs. A build check catches drift. Authenticated home responses, query URLs, uploads, candidate registration, login, administration, API and personal verification results stay out of the sitemap and carry noindex. Staff access still depends on authentication and server-side permission checks. The application varies the homepage by cookie. Keep cache rules sensitive to Cookie and Authorization, never cache personal or query-bearing HTML, and never put signed card links into Search Console, analytics or issue trackers.

## File map

| Paths | Purpose |
| --- | --- |
| `lib/agencyServices.js`, `lib/publicSite.js` | Service copy, FAQs, canonical routes, contact details, schema, metadata, page assembly, config and redirects |
| `public/home.html` moved to `views/agency.html`, `views/home.html` | Shared visual shell, mobile styles, headings, links, original hero and contact sections |
| `public/verification.html`, `public/sitemap.xml`, `public/sw.js`, `server.js` | Public guide and private QR behaviour, discovery, caching, routing, CSP and error responses |
| `scripts/prepare-public-images.js`, `public/img/agency-96.png`, `public/img/kashmir-dusk-{768,1344}.{avif,webp}` | Reproducible image variants from existing originals using Sharp |
| `.env.example`, `public/agency-analytics.js` | Optional public identifiers and consent controls |
| `scripts/check-release.js`, `scripts/omega-inventory.py` | Validate generated pages, sitemap and dependencies. Include the new templates in inventory. |
| `tests/seo.js`, `tests/omega-public-entry.js`, `tests/omega4-contracts.js`, `tests/omega4-worker.js` | Search, responsive layout, privacy, consent, rendered portal contracts and cache upgrade regression checks |
| `docs/omega/` | Updated CHANGELOG, FEATURE_INVENTORY, NEXT_STEPS, PROGRESS.json, PROJECT_STATE, RECOVERY, ROUTE_INVENTORY, SOURCE_INVENTORY, START_HERE, TASK_TRACKER and TEST_RESULTS |
| `SEO-IMPLEMENTATION.md` | This handover |

When the business changes, reconcile the public facts in `lib/publicSite.js`, `views/home.html`, `public/firm-config.js` and the portal with the owner. Rebuild images with `node scripts/prepare-public-images.js` only when the originals change. Keep new routes and the sitemap in sync. No runtime or development package was added to the application.

## Measurements and QA

Lighthouse 13.9.1 ran in Chromium 156 on loopback against the same isolated application stack with default mobile simulation, a warm server, fresh navigation profiles and no analytics. The homepage uses per-metric medians of three runs at each revision. Each other URL had one run per measured revision. Bytes are Lighthouse total transfer weight. Lab timing varies with host load. This excludes a Render cold start and cannot estimate the actual experience on Indian mobile networks.

| Page and build | Performance | Accessibility | Best practices | SEO | FCP | LCP | CLS | Total blocking time | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Home before | 85 | 100 | 100 | 100 | 0.76 s | 4.36 s | 0 | 0 ms | 774,345 |
| Home after | 100 | 100 | 100 | 100 | 0.75 s | 1.13 s | 0 | 0 ms | 138,609 |
| Verification before | 97 | 100 | 100 | 100 | 1.06 s | 2.57 s | 0.019 | 55 ms | 253,925 |
| Verification after | 100 | 100 | 100 | 100 | 0.76 s | 0.76 s | 0 | 0 ms | 64,644 |
| Guards | 100 | 100 | 100 | 100 | 0.67 s | 0.67 s | 0 | 20 ms | 122,838 |
| Staffing | 100 | 100 | 100 | 100 | 0.67 s | 0.67 s | 0 | 43 ms | 122,765 |
| Facilities | 100 | 100 | 100 | 100 | 0.65 s | 0.65 s | 0 | 0 ms | 122,768 |
| Contact | 100 | 100 | 100 | 100 | 0.83 s | 0.83 s | 0 | 15 ms | 122,363 |

Homepage performance scores were 85, 86 and 85 before and 100, 99 and 100 after. One final run recorded 103 ms of blocking time. Requests fell from 12 to 9. The selected mobile hero file fell from 552,692 to 13,481 bytes. The original SEO score already reached 100. It could not measure whether the business appeared for a relevant query. The new pages have no previous baseline.

**Field targets, still unmeasured** — At the 75th percentile aim for LCP ≤ 2.5 s, INP ≤ 200 ms and CLS ≤ 0.1. Check the rolling 28-day Chrome UX Report via Search Console or PageSpeed Insights when enough visits exist. Total blocking time is a lab metric and cannot establish INP. Retest the live mobile homepage after an idle period and again when warm. If cold starts dominate, review always-on hosting with the owner. Keep any CDN limited to public assets, respecting Vary and private/no-store. Remaining lab opportunities include cache lifetimes and the verification stylesheet. Increase lifetimes only with versioned assets.

### Tests performed

- Production-only clean install and build passed in a fresh Git archive. Build checked 133 JavaScript files, 15 inline scripts, 7 structured blocks, 10 package assets and native modules. ESLint and the 43 standard commands passed, including audit, security, print and all ten phase suites. All 42 additional Omega invocations also passed, including registration, profiles, print, QR scans, offline recovery and workflow checks. No live business data was used.
- Chromium checked all six pages with and without JavaScript, unique titles and descriptions, one H1, canonical and share URLs, connected graph references and business contact consistency. It checked 17 distinct local targets, four widths per page and 12 axe scans. The dedicated home test also passed 15 widths, text enlargement and three axe scans. Visual review caught and corrected an edge-to-edge text issue on small screens. AVIF now returns the explicit image MIME type.
- Browser DOMParser, Python ElementTree and robotparser checked XML, unique entries and crawler access. The contact test checked the existing telephone and mail links, declined and accepted analytics, counted each click method once and verified withdrawal. Browser requests to the tag provider were intercepted. No call, email or live analytics delivery occurred. The original public site had no sales form.
- Static contracts were compared with 96ddb25. The comparison now reads the server-rendered card head and excludes obsolete keyword metadata from form-field counts. The QR loading indicator and title hook are retained. The v33 upgrade fixture initially missed its versioned stylesheet. The corrected test passed v33 to v34, offline recovery and private-cache exclusion.
- This JavaScript repository has no tsconfig or native type-check task. External TypeScript 5.9.3 checked the new public modules, image script and analytics with `--allowJs --checkJs --noEmit --target ES2022 --module node16 --skipLibCheck` and Node 24 types. All six graph payloads were checked against schema-dts 2.1.0. Its types require one type string, so the dual-typed agency node was tested once per type. The deployed graph keeps one entity. Live Google rich-result eligibility and field performance remain unverified.
- A production-only install omits pdf-parse, which the test harness imports. The first restore test stopped there. Supplying the development dependency to the external harness resolved it. The production-mode children used the unmodified production bundle on Node 26.15.1 with synthetic PostgreSQL over verified TLS. Startup, emergency controls, staff login, missing mounts, restored private document and PDF reads and simultaneous registration passed. No production migration was run.

### Reproduce locally

Use Node 24, no .env or inherited service variables, and an isolated checkout. Install Playwright 1.66.1 and axe-core 4.14.1 outside the project on NODE_PATH and set CHROME_PATH to a local Chromium executable. Use the repository's safe test runner.

```sh
npm ci
npm run build
npm run lint
npm test
npm run test:security
npm run test:audit
npm run test:print
for n in $(seq 2 11); do npm run "test:phase$n" || exit 1; done
node scripts/safe_test_runner.js tests/seo.js
node scripts/safe_test_runner.js tests/omega-home.js
node scripts/safe_test_runner.js tests/omega-public-entry.js
OMEGA_WORKER_FROM=33 node scripts/safe_test_runner.js tests/omega4-worker.js
python3 scripts/omega-inventory.py --check
```

Use a full clone for the worker test. For Lighthouse, start `PORT=4383 node scripts/safe_test_runner.js server.js` and run `lighthouse http://127.0.0.1:4383/ --only-categories=performance,accessibility,best-practices,seo --output=json --output-path=/tmp/agency-home.json` from a separate QA install. Repeat three times, saving separate reports, and test each sitemap path. See [test results](docs/omega/TEST_RESULTS.md) for the isolated TLS restore procedure.

## Deployment and rollback

1. Review the PR and verify the public business details, right to publish the existing licence information and canonical domain. Confirm the Render custom domain and www policy first. Avoid a conflicting apex-to-www rule. Production settings, TLS, managed backups and durable file storage still require the [existing release checks](docs/omega/DEPLOYMENT.md).
2. Stage the exact branch on an isolated target with indexing disabled at the edge. Serve through Express so the HTML is assembled. Deploy the entire tree including `views`. Use `npm ci --omit=dev && npm run build` and `node server.js`. This change needs no schema changes, package additions or external identifiers. Do not change the QR public origin without checking printed cards.
3. Confirm the six public documents return 200 with public metadata. Check the new custom 404, canonical redirects, login, a synthetic ID, offline recovery and enquiry links. Confirm access controls, noindex and private cache headers on private paths. Never submit a real employee or token-bearing URL to a public validator.
4. Obtain explicit approval before merging. The current Render service deploys changes to main automatically. Monitor its revision, startup and `/api/health`. Verify the actual HTML in a logged-out browser at the apex domain. Check HTTPS, www, mobile layout, direct links and robots response through the real proxy. Ensure requests to the previous host cannot create a redirect loop.
5. If a regression occurs, stop the rollout and restore the previously approved application build through the release owner. Confirm worker activation and cache behaviour. Revert only this PR using normal Git history. No database rollback is required for these SEO changes.


## Owner checklist · Google accounts and manual verification

No Google account access was used. Keep credentials, DNS access and private keys out of Git and chat. Verification, indexing, ranking and local visibility are separate outcomes.

### Search Console

- [ ] In [Google Search Console](https://search.google.com/search-console), choose **Add property → Domain**. Enter `valleysecurityserviceagency.in` without the protocol or path. Copy Google's TXT value, add it at the root in the domain's DNS provider and verify after propagation. Keep the record. Confirm that the person managing the business retains ownership.
- [ ] For URL-prefix verification, use `https://valleysecurityserviceagency.in/` including the trailing slash. Use the existing Google HTML file only if the current account specifies that exact file. Confirm it returns 200 with its original content. Alternatively set `GOOGLE_SITE_VERIFICATION` to the public HTML meta tag's content value in the service environment. Inspect the anonymous homepage source after the approved deploy and click **Verify**. This method verifies a URL-prefix property. DNS is required for the Domain method.
- [ ] Under **Sitemaps** submit [https://valleysecurityserviceagency.in/sitemap.xml](https://valleysecurityserviceagency.in/sitemap.xml) once. Enter only `sitemap.xml` if the console already displays the prefix. Check **Success**, last read date and discovered pages. Six URLs are expected in this version.
- [ ] Inspect the exact homepage URL under **URL inspection → Test live URL**. Check the HTTP status, indexing permission, rendered text, resources and declared canonical. For indexed pages compare Google's selected canonical. Repeat for contact, each service and the clean ID guide. Request indexing for new or materially changed public pages after correcting errors. Do not repeatedly submit unchanged pages or use the Indexing API.
- [ ] In **Indexing → Pages**, filter to submitted pages. Investigate redirects, blocked resources, server errors, soft 404s, duplicate canonicals and crawled but unindexed pages. Keep private exclusions intact. Review **Settings → Crawl stats** for DNS, connectivity, robots, response times and 5xx issues. Check **Manual actions** and **Security issues**. Set owner email alerts and confirm recovery contacts.
- [ ] Use [Rich Results Test](https://search.google.com/test/rich-results) and [Schema Markup Validator](https://validator.schema.org/) on public URLs. Check the entity IDs and breadcrumbs. Schema.org terms can be useful even when Google has no corresponding rich result.

### Google Business Profile and Maps

- [ ] Check [Google Business Profile](https://www.google.com/business/) and Maps for the actual listing. Request access to an existing profile before creating another. Complete the verification method Google offers the owner. A duplicate profile can split reviews and confuse customers.
- [ ] Use the real-world name **Valley Security Service Agency**, subject to signage and legal record confirmation. Use `+91 78893 11608`, `vllscrtservice@gmail.com` and the clean HTTPS homepage. Confirm the address against **Shaheed Gunj, Nath Complex, Srinagar, Jammu and Kashmir 190001**. Check the entrance pin in person. Show an address on Maps only if the location is staffed, signed and eligible to receive customers there. Otherwise use service-area settings and review public address disclosure.
- [ ] Select **Security guard service** if offered in the local category picker. For the existing commercial work, consider an available **Janitorial service** or **Facilities management company** category only when it accurately matches the work. Skip unsupported categories. Use the actual towns or areas served within Google's guidelines. Avoid claiming every district from a single office. Confirm normal and holiday office hours separately from guard shift coverage.
- [ ] Add the three verified commercial services and the ID guide. Do not create a product catalogue. Review this draft before using it on the profile.

> Valley Security Service Agency is based in Shaheed Gunj, Srinagar. We provide security guards, manpower outsourcing and facility management for offices, healthcare premises and institutions in Jammu and Kashmir. Our office can discuss staffing schedules, guard posts and supervision needs. Clients can check agency ID cards using the QR code printed on the badge.

- [ ] Upload current photos of signage, the entrance and suitable working areas. Use staff permission and client approval. Exclude badges, access controls, documents and customer locations without consent. Check driving directions and calls on a real phone. Review profile edits, messages and performance monthly.
- [ ] Invite all eligible customers to give honest feedback through the profile's review link after work is completed. Never incentivise, screen for positive reviews or disclose assignment details in replies. Resolve concerns privately.

### Measurement and authority

- [ ] In **Performance → Search results**, compare the last 28 days with the preceding 28 days. Save an India/mobile view and a separate all-device view. Export aggregate clicks, impressions, CTR and average position by query and landing page. Record the date of launch and changes. Compare with the prior year once there is enough data.
- [ ] Use the **Queries → Custom (regex)** filter `(?i)val+ey[ -]*sec(u)?r(ity|ty)?|valley[ -]*verify` for a starting brand segment. Inspect false matches, abbreviations and spelling variants. Apply **Doesn't match regex** for a non-brand segment, then review by service page. Use `(?i)srinagar|kashmir|jammu|shaheed gunj|near me` for local terms. Search Console does not report every low-volume query. Use Maps performance for calls, website clicks and direction requests.
- [ ] If approved after privacy review, create a GA4 web stream for the public HTTPS origin. Disable automatic enhanced measurement, form and outbound-link collection, ad features and Google signals. Configure retention, access and the privacy notice. Set only the public `GA4_MEASUREMENT_ID` in Render. Empty or invalid configuration keeps analytics off. A visitor must opt in on each supported page. The implementation respects browser privacy signals, excludes private pages, query strings and the verification guide, and omits raw contact destinations from the custom event.
- [ ] Confirm in Tag Assistant and GA4 Realtime that declining issues no tag request, accepting counts a page view, and phone and email clicks generate `contact_click` with `method` set to `phone` or `email`. Register the event parameter as an event-scoped custom dimension. Mark the event as a key event if useful. Count completed enquiries separately using aggregate office records. Link the verified Search Console property to GA4 only if authorised. Never upload personnel or customer identifiers.
- [ ] Reconcile the name, address, phone and URL across genuine profiles. Review relevant local listings such as Justdial and IndiaMART for eligibility, incorrect duplicates and enquiry quality. Ask actual suppliers for factual partner references and recognised local professional bodies for a member listing only where membership exists. Publish a project case study only with client permission and documented outcomes. Seek relevant editorial references to a useful staffing guide from local partners. No purchased links, link exchanges, fake profiles or fabricated reviews.

## Prioritised growth plan

| Deadline | Priority and owner | Action and evidence |
| --- | --- | --- |
| 7 days | P0 · Owner and developer | Confirm domain, address eligibility, licence, opening hours and approved services. Review, approve and release the PR. Verify six live pages, mobile calls, HTTPS, Search Console ownership, sitemap and baseline searches. Resolve launch errors first. |
| 30 days | P1 · Owner and office | Verify the genuine Maps profile, correct duplicate listings, add service details and approved photos. Review crawl errors weekly. Compare brand and non-brand impressions, enquiry intents and qualified calls. Check mobile field data availability. |
| 60 days | P1 · Office and editor | Use genuine caller questions and page-level queries to improve the weakest useful section. Request an authorised project reference or publish a practical checklist. Check local listings and links. Compare like-for-like 28-day windows. |
| 90 days | P2 · Owner and developer | Review indexing, branded and non-branded clicks, relevant local queries, calls, enquiry quality and field vitals. Retest cold loads and repeat the mobile audit. Expand content only for real services with distinct customer needs. Retire inaccurate claims or duplicated pages with appropriate redirects. |

### Reference material

[Google Search Essentials](https://developers.google.com/search/docs/essentials) · [Site names](https://developers.google.com/search/docs/appearance/site-names) · [Local business data](https://developers.google.com/search/docs/appearance/structured-data/local-business) · [Sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [Canonical URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) · [Profile guidelines](https://support.google.com/business/answer/3038177) · [Local results](https://support.google.com/business/answer/7091) · [Core Web Vitals](https://web.dev/articles/vitals)

These are official references for the release owner. Search engines determine when and how they index, rank and display a website.
