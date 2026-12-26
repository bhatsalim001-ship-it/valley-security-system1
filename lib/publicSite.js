'use strict';

const fs = require('node:fs');
const path = require('node:path');
const services = require('./agencyServices');

// Business canonicals are independent of preview hosts and the QR link origin.
const origin = 'https://valleysecurityserviceagency.in';
const root = origin + '/';
const agency = 'Valley Security Service Agency';
const siteName = 'Valley Security System';
const phone = '+917889311608';
const email = 'vllscrtservice@gmail.com';
const address = {
  '@type':'PostalAddress', streetAddress:'Shaheed Gunj, Nath Complex', addressLocality:'Srinagar',
  addressRegion:'Jammu and Kashmir', postalCode:'190001', addressCountry:'IN'
};
const areas = [
  {'@type':'City', name:'Srinagar'},
  {'@type':'AdministrativeArea', name:'Jammu and Kashmir'}
];
const image = root + 'img/creator-kashmir-dusk.jpg';
const imageAlt = 'Snow-covered peaks above a forested valley in Kashmir at dusk';
const home = {
  path:'/', label:'Home', title:'Valley Security Service Agency | Security Guards in Srinagar',
  description:'Contact Valley Security Service Agency in Srinagar for security guards, manpower outsourcing and facility management in Jammu and Kashmir. Verify a staff ID online.'
};
const contact = {
  path:'/contact', label:'Contact', title:'Contact Valley Security Service Agency | Srinagar Office',
  description:'Call +91 78893 11608 or email the Shaheed Gunj office in Srinagar for guard coverage, staffing, facility management or employee ID verification help.'
};
const verification = {
  path:'/verification.html', label:'Employee ID verification', category:'Identity',
  title:'Verify a Staff ID Card | Valley Security Service Agency',
  description:'Scan the QR code on a Valley Security Service Agency badge to check its current status. Learn how to compare a card and when to call the Srinagar office.',
  summary:'Check the status of a guard or staff ID using the QR code printed on the card.'
};
const offers = [...services, verification];
const pages = [home, ...services, verification, contact];
const paths = pages.map(page => page.path);
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ref = id => ({'@id':id});
const businessId = root + '#agency';
const siteId = root + '#website';
const contactId = root + '#office';
const serviceId = item => origin + item.path + '#service';

function structuredData(page) {
  const url = origin + page.path;
  /** @type {Array<{'@type': string|string[], '@id': string, [property:string]: unknown}>} */
  const graph = [
    {
      '@type':['Organization','LocalBusiness'], '@id':businessId, name:agency,
      alternateName:['Valley Security','Valley Security Agency'], url:root,
      logo:root + 'icon-512.png', image, telephone:phone, email, address, areaServed:areas,
      contactPoint:ref(contactId)
    },
    {'@type':'ContactPoint','@id':contactId, contactType:'Customer service', telephone:phone, email, url:origin + contact.path},
    {'@type':'WebSite','@id':siteId, name:siteName, alternateName:[agency,'Valley Security'], url:root, publisher:ref(businessId), inLanguage:'en-IN'}
  ];
  const web = {
    '@type':page === contact ? 'ContactPage' : 'WebPage', '@id':url + '#page',
    url, name:page.title, description:page.description, inLanguage:'en-IN',
    isPartOf:ref(siteId), about:ref(businessId),
    mainEntity:ref(offers.includes(page) ? serviceId(page) : businessId)
  };
  if (page !== home) {
    web.breadcrumb = ref(url + '#breadcrumb');
    graph.push({'@type':'BreadcrumbList', ...web.breadcrumb, itemListElement:[home,page].map((item,index) => ({
      '@type':'ListItem', position:index+1, name:item.label, item:origin + item.path
    }))});
  }
  graph.push(web);
  for (const item of offers) {
    if (page !== home && page !== item) continue;
    graph.push({
      '@type':'Service', '@id':serviceId(item), name:item.label, serviceType:item.label,
      url:origin + item.path, description:item.summary, provider:ref(businessId), areaServed:areas
    });
  }
  return JSON.stringify({'@context':'https://schema.org','@graph':graph}).replaceAll('<','\\u003c');
}

function head(page, verificationToken) {
  const title = escape(page.title);
  const description = escape(page.description);
  const url = origin + page.path;
  return `<title${page === verification ? ' id="verify-page-title"' : ''}>${title}</title>
    <meta name="description" content="${description}">
    <link rel="canonical" href="${url}">
    <link rel="icon" type="image/png" sizes="96x96" href="/img/agency-96.png">
    <link rel="apple-touch-icon" href="/favicon.png">
    ${page === home && verificationToken ? `<meta name="google-site-verification" content="${verificationToken}">` : ''}
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="${siteName}">
    <meta property="og:locale" content="en_IN">
    <meta property="og:url" content="${url}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:image" content="${image}">
    <meta property="og:image:width" content="1344">
    <meta property="og:image:height" content="756">
    <meta property="og:image:alt" content="${imageAlt}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}">
    <meta name="twitter:image" content="${image}">
    <meta name="twitter:image:alt" content="${imageAlt}">
    <script type="application/ld+json">${structuredData(page)}</script>`;
}

const office = `<div class="contact-grid">
  <div class="contact-card"><span>Phone</span><a href="tel:${phone}">+91 78893 11608</a></div>
  <div class="contact-card"><span>Email</span><a href="mailto:${email}">${email}</a></div>
  <div class="contact-card"><span>Office address</span><address>${address.streetAddress}, ${address.addressLocality}, Jammu &amp; Kashmir ${address.postalCode}</address></div>
</div>`;
const cards = offers.map((item,index) => `<article class="service-card">
    <div class="service-num">0${index+1} // ${item.category}</div>
    <h3><a href="${item.path}">${escape(item.label)}</a></h3>
    <p>${escape(item.summary)}</p>
</article>`).join('\n');

const trail = page => `<nav class="trail" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><span aria-current="page">${page.label}</span></nav>`;
function related(page) {
  return `<nav class="related" aria-label="Other services">${offers.filter(item => item !== page)
    .map(item => `<a class="more" href="${item.path}">${item.label}</a>`).join('')}</nav>`;
}

function servicePage(page) {
  return `<article class="wrap detail">
    ${trail(page)}
    <h1>${escape(page.heading)}</h1>
    <p class="hero-lead">${escape(page.lead)}</p>
    <a class="btn btn-primary" href="/contact">${page.action}</a>
    <h2>${page.section}</h2>
    ${page.paragraphs.map(text => `<p>${escape(text)}</p>`).join('\n')}
    <h2>${page.checklistTitle}</h2>
    <ul>${page.checklist.map(item => `<li>${escape(item)}</li>`).join('')}</ul>
    <section class="faq"><h2>Common questions</h2>
    ${page.questions.map(([question,answer]) => `<details><summary>${escape(question)}</summary><p>${escape(answer)}</p></details>`).join('\n')}
    </section>
    <h2>Contact our Srinagar office</h2>
    ${office}
    ${related(page)}
  </article>`;
}

const contactPage = `<div class="wrap detail">
  ${trail(contact)}
  <h1>Contact Valley Security Service Agency</h1>
  <p class="hero-lead">Our office is in Nath Complex, Shaheed Gunj, Srinagar. Call before visiting to confirm availability and directions.</p>
  ${office}
  <a class="more" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(agency + ', ' + address.streetAddress + ', Srinagar 190001')}" rel="noreferrer">Find the office address on Google Maps</a>
  <h2>Request guard coverage or staffing</h2>
  <p>Tell us the locality, type of premises, hours of coverage and proposed start date. For a site outside Srinagar, please confirm coverage with the office before making arrangements.</p>
  <p>For a tender, include the public reference number and deadline. Please keep identity documents and private staff details out of initial enquiries.</p>
  <h2>Questions about a staff ID or job application?</h2>
  <p>Use the <a href="/verification.html">ID verification instructions</a> to check a badge. Call the office if a card cannot be verified. Never forward a private QR link.</p>
  <p>Applying for work? Use <a href="/register.html">candidate registration</a> or the project link supplied by the agency.</p>
  ${related(contact)}
</div>`;
const missing = `<div class="wrap detail">
  <h1>Page not found</h1>
  <p>Check the address or choose a service below. If you scanned a badge, use the original QR code on the card.</p>
  <a class="more" href="/">Valley Security Service Agency home</a>
  ${related(null)}
  <a class="more" href="/contact">Contact the Srinagar office</a>
</div>`;

// Render once at startup. No request data, staff records or database queries.
function createPublicSite(env = {}) {
  const token = /^[\w-]{10,150}$/.test(env.GOOGLE_SITE_VERIFICATION || '') ? env.GOOGLE_SITE_VERIFICATION : '';
  const shell = read('views/agency.html');
  const layout = (metadata, body) => shell.replace('<!-- page-head -->', () => metadata)
    .replace('<!-- page-content -->', () => body);
  const homePage = read('views/home.html').replace('<!-- services -->', cards).replace('<!-- contact -->', office);
  const html = new Map();
  let cardPortal;
  for (const page of pages) {
    const metadata = head(page, token);
    if (page === verification) {
      const portal = read('public/verification.html').replace('<!-- page-head -->', () => metadata)
        .replace('<!-- breadcrumb -->', trail(page));
      cardPortal = portal;
      // Keep QR processing and icon libraries off the anonymous guide.
      html.set(page.path, portal.replace(/<script data-card-only[^>]*>[\s\S]*?<\/script>|<link data-card-only[^>]*>/g, ''));
    } else {
      const body = page === home ? homePage : page === contact ? contactPage : servicePage(page);
      html.set(page.path, layout(metadata, body));
    }
  }
  const notFound = layout('<title>Page not found | Valley Security Service Agency</title><meta name="robots" content="noindex">', missing);
  // Only a public Measurement ID may reach the browser. No analytics markup
  // is included in ordinary HTML unless the operator explicitly configures it.
  const measured = new Map();
  const id = env.GA4_MEASUREMENT_ID || '';
  if (/^G-[A-Z0-9]{10}$/.test(id)) {
    const choice = `<div class="wrap"><div class="consent" hidden>
      <p id="usage-note">Optional usage measurement lets Google Analytics use cookies to count this page view and clicks on call and email links. Your choice applies to this page only.</p>
      <button type="button" aria-describedby="usage-note" id="allow-usage">Allow measurement</button>
      <button type="button" id="decline-usage">No thanks</button>
    </div></div>
    <script defer src="/agency-analytics.js" data-measurement="${id}"></script>`;
    for (const [route, body] of html) {
      if (route !== verification.path) measured.set(route, body.replace('<!-- analytics -->', choice));
    }
  }
  return {html, cardPortal, notFound, measured};
}

// Only canonicalise known public routes. Never forward a query (including
// badge credentials), an auth cookie or a user-generated host to another origin.
const aliases = new Map([['/home.html','/'], ['/home','/'], ['/contact.html','/contact'],
  ['/verification',verification.path], ['/services','/#services']]);
function publicRedirect(req, production) {
  if (!['GET','HEAD'].includes(req.method)) return null;
  if (req.originalUrl.includes('?')) return /^\/home\.html\/?$/i.test(req.path) ? '/' : null;
  const lower = req.path.toLowerCase().replace(/\/+$/, '') || '/';
  const target = aliases.get(lower) || lower;
  if (!aliases.has(lower) && !paths.includes(target)) return null;
  if (production && !req.cookies?.auth_token && !req.headers.authorization) {
    const host = (req.headers.host || '').toLowerCase().replace(/:(80|443)$/, '');
    const apex = new URL(origin).hostname;
    // Render terminates TLS. Only honor forwarded HTTP behind a trusted proxy.
    const http = req.app.get('trust proxy') === 1 && req.get('x-forwarded-proto') && req.protocol === 'http';
    if (host === 'www.' + apex || (host === apex && http)) return origin + target;
  }
  return req.path === target ? null : target;
}

module.exports = {createPublicSite, origin, paths, publicRedirect};
