import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readHtml = (rel) => fs.readFileSync(path.resolve('frontend', rel), 'utf8');

const PAGES = [
  ['index.html', ['header-slot', 'footer-slot', 'main-content', 'homeServiceGrid', 'firstVisitTimeline', 'serviceModal']],
  ['404.html', ['header-slot', 'footer-slot', 'main-content']],
  ['pages/about.html', ['header-slot', 'footer-slot', 'main-content', 'teamGrid', 'galleryLightbox', 'lightboxImg', 'lightboxCounter']],
  ['pages/services.html', ['header-slot', 'footer-slot', 'main-content', 'serviceSort', 'serviceSearch', 'askDrQuackServicesBtn', 'servicesGrid', 'serviceModal']],
  ['pages/contact.html', ['header-slot', 'footer-slot', 'main-content', 'clinicOpenStatus', 'clinicHoursList', 'clinicMap', 'locateBtn', 'routeSummary', 'mapAlert', 'clinicDirections', 'inquiryForm', 'inquiryReceipt', 'receiptRef']],
  ['pages/appointment.html', ['header-slot', 'footer-slot', 'main-content', 'bookingStepper', 'dateStrip', 'slotGroups', 'slotEndBadge', 'rescheduleBanner', 'gcalBtn', 'icsBtn', 'cancelApptDialog']],
  ['account/login.html', ['header-slot', 'footer-slot', 'loginForm', 'forgotPasswordLink']],
  ['account/signup.html', ['header-slot', 'footer-slot', 'signupForm', 'checkEmailCard']],
  ['account/complete-profile.html', ['header-slot', 'footer-slot', 'profileForm', 'waitCard']],
  ['account/welcome.html', ['header-slot', 'footer-slot', 'welcomeCard', 'waitCard']],
  ['account/reset-password.html', ['header-slot', 'footer-slot', 'main-content', 'requestResetForm', 'updatePasswordForm']],
  ['account/portal.html', ['header-slot', 'footer-slot', 'main-content', 'portalApp', 'panel-appointments', 'panel-records', 'panel-bills', 'panel-profile', 'portalCancelDialog', 'profilePrefsForm']],
  ['admin/index.html', ['header-slot', 'footer-slot', 'main-content', 'dashboard', 'askDrQuackBtn', 'registerWalkinBtn', 'bulkBar', 'apptLoadMore', 'createBillBtn', 'addStockItemBtn', 'exportAnalyticsCsv', 'view-revenue', 'revKpis', 'revTrendChart', 'revMethodsChart', 'revLedgerBody', 'exportRevenueCsv', 'chStatusDonut', 'chPeakHours', 'view-dr-quack', 'drQuackFullHost', 'confirmDialog', 'confirmReasonInput', 'rescheduleDialog']],
  ['admin/patient.html', ['header-slot', 'footer-slot', 'main-content', 'profilePage', 'xProfile']],
];

for (const [page, requiredIds] of PAGES) {
  test(`DOM contract: ${page}`, () => {
    const html = readHtml(page);
    assert.ok(html.includes('assets/images/brand/favicon.svg'), `${page} must use lightweight favicon.svg`);
    assert.ok(!html.includes('favicon.jpg'), `${page} must not reference deleted favicon.jpg`);
    for (const id of requiredIds) {
      assert.match(html, new RegExp(`id="${id}"`), `${page} missing id="${id}"`);
    }
  });
}
