'use strict';

// The only external request is made after a visitor opts in, on the official
// origin. No link target, form field, staff ID or badge query is an event field.
(() => {
  const id = document.currentScript?.dataset.measurement;
  const choice = document.querySelector('.consent');
  if (!(choice instanceof HTMLElement) || !/^G-[A-Z0-9]{10}$/.test(id || '') ||
      location.origin !== 'https://valleysecurityserviceagency.in' ||
      location.search || ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl) || navigator.doNotTrack === '1') return;
  const allow = document.getElementById('allow-usage');
  const decline = document.getElementById('decline-usage');
  if (!(allow instanceof HTMLButtonElement) || !(decline instanceof HTMLButtonElement)) return;
  choice.hidden = false;
  decline.addEventListener('click', () => { choice.hidden = true; });
  allow.addEventListener('click', () => {
    if (location.search) return;
    allow.disabled = true;
    decline.hidden = true;
    /** @type {Window & {dataLayer?: IArguments[]}} */
    const analytics = window;
    analytics.dataLayer ||= [];
    function gtag() { analytics.dataLayer.push(arguments); }
    gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'granted'});
    gtag('js', new Date());
    gtag('config',id,{
      page_location:location.origin + location.pathname, page_referrer:'',
      cookie_expires:1800, cookie_update:false,
      allow_google_signals:false, allow_ad_personalization_signals:false
    });
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    document.head.append(tag);
    const recordContact = event => {
      const link = event.target.closest('a[href]');
      if (link && ['tel:', 'mailto:'].includes(link.protocol)) {
        gtag('event', 'contact_click', {method:link.protocol === 'tel:' ? 'phone' : 'email'});
      }
    };
    document.addEventListener('click', recordContact);
    allow.textContent = 'Stop measurement';
    allow.disabled = false;
    allow.addEventListener('click', () => {
      window['ga-disable-' + id] = true;
      gtag('consent','update',{analytics_storage:'denied'});
      document.removeEventListener('click', recordContact);
      choice.hidden = true;
    }, {once:true});
  }, {once:true});
})();
