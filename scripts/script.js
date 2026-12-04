    // ══════════════════════════════════════════════════════════════
    // ROUTER + SHARED STATE
    // Every screen lives in its own .html file and loads this one
    // script. State that used to sit in memory is persisted to
    // sessionStorage so it survives a real page navigation.
    // ══════════════════════════════════════════════════════════════
    // Paths are relative to the site root: index.html sits there, every
    // other screen lives in pages/.
    const ROUTES = {
      landing: 'index.html',
      auth: 'pages/auth.html',
      onboarding: 'pages/onboarding.html',
      evaluation: 'pages/evaluation.html',
      quiz: 'pages/quiz.html',
      app: 'pages/app.html',
      // No .html: vercel.json rewrites /pages/chat to the file, and this is
      // the address students see. Only the deployed site can chat anyway.
      chat: 'pages/chat',
      careerquiz: 'pages/career_quiz.html',
      ailoading: 'pages/ai_loading.html',
      airesults: 'pages/career_results.html',
      paywall: 'pages/paywall.html',
      adminlogin: 'pages/admin_login.html',
      admin: 'pages/admin.html'
    };

    // These are .page divs inside app.html — they still switch in place.
    const APP_PAGES = ['dashboard', 'results', 'explorer', 'careerdetail', 'roadmap', 'contests', 'settings', 'space'];

    // Which file are we on? Set via <body data-page="...">
    const CURRENT_PAGE = (document.body && document.body.dataset.page) || 'landing';
    let currentApp = CURRENT_PAGE;

    // Only the landing page sits at the site root; everything else is one
    // level down in pages/ and has to climb out before following a route.
    // Derived from data-page rather than sniffing location.pathname so the
    // folder the site happens to be deployed into can't fool it, and kept
    // relative so subfolder hosting and file:// both still work.
    const BASE = CURRENT_PAGE === 'landing' ? '' : '../';
    function routeTo(id) {
      const file = ROUTES[id];
      return file ? BASE + file : null;
    }

    // ── Shared state ──
    const STATE_KEY = 'careerai_state';
    function loadState() {
      try { return JSON.parse(sessionStorage.getItem(STATE_KEY)) || {}; }
      catch (e) { return {}; }
    }
    function saveState(patch) {
      const s = loadState();
      Object.assign(s, patch);
      try { sessionStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch (e) { /* private mode */ }
    }
    function clearState() { try { sessionStorage.removeItem(STATE_KEY); } catch (e) { } }
    // The state belongs to the student who was logged in when it was saved.
    // A different student logging in on the same tab (the last one's cookie
    // expired, so logout() never ran) must not inherit their answers, results
    // or unsaved quiz run, which cqSaveRun would post to the new account.
    // The same student logging back in keeps everything.
    function claimState(studentId) {
      if (loadState().owner !== studentId) clearState();
      saveState({ owner: studentId });
    }

    // -- Session + access --
    // Accounts live behind window.CareerAPI (scripts/careerapi_mock.js until
    // careerAPI exists). The app is all or nothing: every page in PAID_PAGES
    // stays hidden until the access check passes, and otherwise sends the
    // student to login (no session) or the paywall (no plan).
    const PAID_PAGES = ['app', 'chat', 'onboarding', 'evaluation', 'quiz', 'careerquiz', 'ailoading', 'airesults'];
    function isLoggedIn() { return !!(window.CareerAPI && CareerAPI.auth.hasSession()); }
    function requireAccess() {
      if (!window.CareerAPI) return Promise.resolve(true);
      return CareerAPI.me.access().then(a => {
        // A new tab has a valid cookie but no session flag yet, and the flag
        // is what quiz saving and the login page go by. GET /me sets it.
        if (a.has_access) return isLoggedIn() ? true : CareerAPI.me.get().then(() => true, () => true);
        redirect('paywall');
        return false;
      }, err => {
        if (err.status === 401) redirect('auth');
        else accessFailed(err);
        return false;
      });
    }
    // The access check itself failed (network, 5xx). The page stays hidden,
    // since access is unknown, so say what happened in its place and offer
    // a retry instead of leaving the student on a blank screen.
    function accessFailed(err) {
      document.body.innerHTML =
        '<main class="access-failed"><section class="card empty" role="alert">' + illo('lock', 'lg') +
        '<h1 class="empty-title">We couldn\'t check your access</h1>' +
        '<p class="empty-text">Check your internet connection and try again.' + (err && err.message ? ' (' + esc(err.message) + ')' : '') + '</p>' +
        '<div class="cluster"><button class="btn btn-primary" onclick="location.reload()">' + icon('refresh-cw') + 'Try again</button></div>' +
        '</section></main>';
      document.body.style.visibility = '';
    }

    // -- Markup helpers shared by every builder (design system: /css/*.css) --
    const SPRITE = '/assets/icons/sprite.svg';
    function icon(name, cls) { return '<svg class="' + (cls || 'icon') + '" aria-hidden="true"><use href="' + SPRITE + '#i-' + name + '"/></svg>'; }
    function illo(name, size) {
      return '<div class="illo' + (size ? ' illo-' + size : '') + '"><img src="/assets/illustrations/' + name + '-' + (size === 'lg' ? 400 : 200) + '.webp" alt=""></div>';
    }
    // Data from the API and the quiz engine carries emoji; the design never shows them.
    function stripEmoji(s) { return String(s == null ? '' : s).replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '').replace(/\s+/g, ' ').trim(); }
    function fitClass(pct) { return pct >= 75 ? 'fit-strong' : pct >= 55 ? 'fit-good' : 'fit-low'; }
    function fitLabel(pct) { const p = Math.round(pct || 0); return (p >= 75 ? 'Strong fit' : p >= 55 ? 'Good fit' : 'Low fit') + ', ' + p + '%'; }

    // -- Career catalogue --
    // The careers the quiz matches against, the explorer lists and roadmaps
    // belong to live in careerAPI (GET /careers). Paid pages load them before
    // initPage(); riasec_engine.js and the rest read the RIASEC_CAREERS global.
    // Kept for the tab's session so each page change doesn't refetch them.
    window.RIASEC_CAREERS = window.RIASEC_CAREERS || [];
    const CAREERS_CACHE = 'careerai_careers';
    function loadCareers() {
      try {
        const cached = JSON.parse(sessionStorage.getItem(CAREERS_CACHE));
        if (cached && cached.length) { window.RIASEC_CAREERS = cached; return Promise.resolve(true); }
      } catch (e) { }
      if (!window.CareerAPI) return Promise.resolve(false);
      return CareerAPI.careers.list().then(r => {
        window.RIASEC_CAREERS = r.careers || [];
        try { sessionStorage.setItem(CAREERS_CACHE, JSON.stringify(window.RIASEC_CAREERS)); } catch (e) { }
        return true;
      }, () => false);
    }

    // -- Theme --
    // Stored in localStorage, not sessionStorage: a theme choice should
    // outlive the tab, unlike quiz progress. The <html data-theme> attribute
    // is what style.css keys off, and it is set by an inline snippet in every
    // page's <head> so the first paint is already correct -- without that,
    // a dark-mode user gets a white flash on every navigation.
    const THEME_KEY = 'careerai_theme';

    function storedTheme() {
      try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; }
    }

    function applyTheme(theme) {
      const t = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', t);
      document.querySelectorAll('.theme-toggle').forEach(b => {
        b.setAttribute('aria-pressed', String(t === 'dark'));
        b.setAttribute('title', 'Dark theme');
        if (!b.classList.contains('more-link')) b.setAttribute('aria-label', 'Dark theme');
      });
    }

    function toggleTheme() {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode */ }
      applyTheme(next);
    }

    function initTheme() {
      // The head snippet already set the attribute; this re-runs applyTheme
      // only to label the toggle buttons, which do not exist that early.
      // Light is the default until the user picks dark with the toggle; the
      // OS colour-scheme preference is deliberately ignored.
      applyTheme(storedTheme() || 'light');
    }

    // ── Screen switching → real page navigation ──
    // A move the student chose adds a history entry. A redirect -- a guard
    // bouncing them to login or the paywall, an interstitial like ai_loading
    // handing on -- replaces the current entry instead, so Back never lands
    // on a page that just bounces forward again.
    function show(id, replace) {
      if (APP_PAGES.includes(id)) {
        if (CURRENT_PAGE === 'app') { appGo(appDefaultHash(id), replace); return; }  // already inside the shell
        go(routeTo('app') + appHash(id), replace);
        return;
      }
      const file = routeTo(id);
      if (file) go(file, replace);
    }
    function redirect(id) { show(id, true); }
    function go(url, replace) {
      if (replace) location.replace(url); else location.href = url;
    }

    // In-page "← Back" buttons: step back through history when the page
    // before this one was ours, else go to the fallback screen (a bookmark,
    // a link opened in a new tab).
    function goBack(fallback) {
      let ours = false;
      try { ours = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (e) { }
      if (ours && history.length > 1) history.back(); else show(fallback);
    }

    function logout() {
      const done = () => { clearState(); location.replace(routeTo('landing')); };
      if (window.CareerAPI) CareerAPI.auth.logout().then(done, done);
      else done();
    }

    // ── Mobile sidebar drawer (phone breakpoint only) ──
    function syncMoreButton() {
      document.querySelectorAll('.tab-more').forEach(b => b.setAttribute('aria-expanded', String(document.body.classList.contains('nav-open'))));
    }
    function toggleSidebar() { document.body.classList.toggle('nav-open'); syncMoreButton(); }
    function closeSidebar() { document.body.classList.remove('nav-open'); syncMoreButton(); }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('nav-open')) closeSidebar();
    });

    // On phones the drawer is a bottom sheet: drag it down to dismiss.
    // Only from the top of its scroll, so scrolling the sheet still works.
    (function () {
      const sheet = document.querySelector('.more-sheet') || document.querySelector('.sidebar');
      if (!sheet) return;
      let y0 = null, dy = 0;
      sheet.addEventListener('touchstart', e => {
        if (!document.body.classList.contains('nav-open') || sheet.scrollTop > 0) return;
        y0 = e.touches[0].clientY; dy = 0;
      }, { passive: true });
      sheet.addEventListener('touchmove', e => {
        if (y0 === null) return;
        dy = Math.max(0, e.touches[0].clientY - y0);
        if (dy > 0) { sheet.classList.add('dragging'); sheet.style.transform = 'translateY(' + dy + 'px)'; }
      }, { passive: true });
      sheet.addEventListener('touchend', () => {
        if (y0 === null) return;
        y0 = null;
        sheet.classList.remove('dragging');
        sheet.style.transform = '';
        if (dy > 90) closeSidebar();
      });
    })();

    // ── App router (app.html) ──
    // The view, and what it is showing, live in the hash, so Back/Forward,
    // a reload and a pasted link all land in the same place:
    //   #/dashboard  #/results  #/contests  #/settings
    //   #/explorer?q=&group=&stream=&fit=&sort=
    //   #/careerdetail/<career>?from=explorer
    //   #/roadmap  (the picked career is kept in state, not the address)
    //   #/space/<career>?tab=jobs
    // The '#/' prefix matters: a bare '#dashboard' matches a real element id,
    // and the browser scroll-anchors to it on load, shoving the page down
    // under the sticky header.
    function appHash(page, arg, params) {
      const h = '#/' + page + (arg ? '/' + encodeURIComponent(arg) : '');
      const q = new URLSearchParams();
      Object.keys(params || {}).forEach(k => { if (params[k] != null && params[k] !== '') q.set(k, params[k]); });
      const qs = q.toString();
      return qs ? h + '?' + qs : h;
    }

    function appParse() {
      const raw = (location.hash || '').replace(/^#\/?/, '');
      const cut = raw.indexOf('?');
      const path = (cut === -1 ? raw : raw.slice(0, cut)).split('/').filter(Boolean);
      let page = path[0] || '';
      if (page === 'progress') page = 'contests';  // old address of this page
      let arg = null;
      try { arg = path.length > 1 ? decodeURIComponent(path.slice(1).join('/')) : null; } catch (e) { }
      const params = {};
      new URLSearchParams(cut === -1 ? '' : raw.slice(cut + 1)).forEach((v, k) => { params[k] = v; });
      return APP_PAGES.includes(page) ? { page: page, arg: arg, params: params } : { page: 'dashboard', arg: null, params: {} };
    }

    // Where the sidebar sends each view: back to whatever it showed last
    // (the explorer keeps its filters, the roadmap its career).
    function appDefaultHash(page) {
      if (page === 'explorer') return appHash('explorer', null, exParams());
      if (page === 'space') return appHash('space', spCareer, { tab: spTab === 'all' ? null : spTab });
      return appHash(page);
    }

    let appRendered = null;   // the hash currently drawn
    let appView = null;       // the .page currently shown

    // A new view (or a new career in one): its own history entry.
    function appGo(h, replace) {
      if (h === location.hash) { appRoute(true); return; }
      try { history[replace ? 'replaceState' : 'pushState']({ app: true }, '', h); }
      catch (e) { location.hash = h; return; }  // hashchange routes it
      appRoute();
    }

    // Opens a view from any page: in place inside app.html, else a
    // navigation to it.
    function appOpen(page, arg, params) {
      const h = appHash(page, arg, params);
      if (CURRENT_PAGE === 'app') appGo(h); else location.href = routeTo('app') + h;
    }

    // Filters and tabs rewrite the address of the view on screen without
    // adding entries, so Back leaves the view instead of undoing each chip.
    function appSetHash(h) {
      if (h !== location.hash) { try { history.replaceState(history.state, '', h); } catch (e) { } }
      appRendered = location.hash;
    }

    function appRoute(force) {
      // The chat used to be a view here; it is its own page now.
      if (/^#\/?chat(?![\w-])/.test(location.hash)) { redirect('chat'); return; }
      if (!force && location.hash === appRendered) return;
      const r = appParse();
      appSetHash(appHash(r.page, r.arg, r.params));  // tidy an old or hand-typed address
      const changed = r.page !== appView;
      appView = r.page;
      document.querySelectorAll('.page').forEach(p => { p.hidden = true; p.classList.remove('active'); });
      const pg = document.getElementById(r.page);
      if (pg) { pg.hidden = false; pg.classList.add('active'); }
      // Career detail has no sidebar entry of its own: light up where it was opened from.
      if (r.page === 'careerdetail') cdFrom = CD_BACK[r.params.from] ? r.params.from : null;
      const navPage = r.page === 'careerdetail' ? (cdFrom || 'results') : r.page;
      document.querySelectorAll('.nav-item, .user-profile, .tab, .more-link').forEach(n => {
        if (!n.dataset.page) return;
        const on = n.dataset.page === navPage;
        n.classList.toggle('active', on);
        if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
      });
      document.querySelectorAll('.tab-more').forEach(b => b.classList.toggle('active', ['results', 'explorer', 'space', 'settings'].includes(navPage)));
      closeSidebar(); // collapse the More sheet
      // The explorer's filter drawer sits on <body>, outside the page divs.
      if (document.body.classList.contains('ex-filters-open')) exCloseFilters();
      if (changed) window.scrollTo(0, 0);
      // Sync quiz results into the page just revealed
      if (r.page === 'dashboard') syncDashboard();
      else if (r.page === 'results') syncResults();
      else if (r.page === 'explorer') syncExplorer(r.params);
      else if (r.page === 'roadmap') rmLoad(r.arg);
      else if (r.page === 'contests') syncProgress();
      else if (r.page === 'settings') syncSettings();
      else if (r.page === 'space') spLoad(r.arg, r.params.tab);
      else if (r.page === 'careerdetail') cdRender(r.arg);
    }

    // Sidebar and in-app buttons. From another page it opens app.html there;
    // a screen with a file of its own (the chat) is navigated to instead.
    function navTo(pageId) {
      if (ROUTES[pageId]) { show(pageId); return; }
      if (CURRENT_PAGE !== 'app') { location.href = routeTo('app') + appHash(pageId); return; }
      appGo(appDefaultHash(pageId));
    }

    // ── Step pages: Back steps back ──
    // Onboarding, the career quiz and the contest move between steps in
    // place. While the student is past the first step the page keeps one
    // extra history entry, a guard: the browser's Back pops it and the page
    // steps back instead of leaving, then re-arms it. The step is shown in
    // the hash (#/q/7) so a reload lands on it. One entry rather than one
    // per step, so finishing never leaves a trail of dead steps behind.
    let stepOnBack = null, stepLeaving = null;
    function stepArmed() { return !!(history.state && history.state.step); }

    // onBack() steps back and returns true, or returns false at the first step.
    function stepInit(onBack) {
      if (!stepOnBack) {
        window.addEventListener('popstate', () => {
          if (stepLeaving) { const next = stepLeaving; stepLeaving = null; next(); return; }
          if (stepArmed()) return;              // Forward onto the guard
          if (!stepOnBack()) history.back();    // nothing left to step back to: leave
        });
      }
      stepOnBack = onBack;
    }

    // Called after each step is drawn.
    function stepSync(canGoBack, hash) {
      try {
        if (canGoBack && !stepArmed()) history.pushState({ step: 1 }, '', hash);
        else history.replaceState(history.state, '', hash);
      } catch (e) { }
    }

    // Leaving the step page (finished): drop the guard first, so the next
    // page replaces this one's entry instead of stacking on top of it.
    function stepLeave(next) {
      if (!stepArmed()) { next(); return; }
      stepLeaving = next;
      history.back();
    }

    // Leaving the step page unfinished (Back on the first step, the
    // contest's close button): back to where the student came from. Through
    // stepLeave, or goBack's history.back() would only pop the guard and
    // the page would step back a question instead of leaving.
    function stepExit(fallback) { stepLeave(() => goBack(fallback)); }

    // ── Per-page init: replaces the old single-page bootstrap ──
    document.addEventListener('DOMContentLoaded', () => {
      initTheme();
      if (!PAID_PAGES.includes(CURRENT_PAGE)) { initPage(); return; }
      // Hidden, not blank: the markup is already there, it just must not be
      // seen (or a quiz started) before the server says this student has paid.
      document.body.style.visibility = 'hidden';
      Promise.all([requireAccess(), loadCareers()]).then(([ok, careers]) => {
        if (!ok) return;
        if (!careers) alert("Couldn't load the career list. Check your connection and reload the page.");
        return cqLoadSaved().then(() => {
          cqRerankSaved();
          document.body.style.visibility = '';
          initPage();
        });
      });
    });

    // The Contests LIVE badge in the sidebar and tab bar (spec §4.2): on while a
    // contest is open. The contest state is cached for 5 minutes in the tab, so
    // moving between pages doesn't refetch it; the leaderboard passes in fresh state.
    const LIVE_KEY = 'careerai_contest_live';
    function contestIsLive(st) {
      const c = st && st.contest;
      return !!(c && c.status !== 'upcoming' && c.status !== 'closed' && Date.parse(c.closes_at) > Date.now());
    }
    function showLiveBadge(live) {
      document.querySelectorAll('.nav-live, .tab-live').forEach(el => { el.hidden = !live; });
    }
    function syncLiveBadge(state) {
      if (state) {
        const live = contestIsLive(state);
        try { sessionStorage.setItem(LIVE_KEY, JSON.stringify({ live, at: Date.now(), until: state.contest ? state.contest.closes_at : null })); } catch (e) { }
        showLiveBadge(live);
        return;
      }
      let cached = null;
      try { cached = JSON.parse(sessionStorage.getItem(LIVE_KEY)); } catch (e) { }
      if (cached && Date.now() - cached.at < 5 * 60e3) {
        showLiveBadge(cached.live && (!cached.until || Date.parse(cached.until) > Date.now()));
        return;
      }
      if (typeof ContestAPI === 'undefined') { showLiveBadge(false); return; }
      ContestAPI.getState().then(st => syncLiveBadge(st), () => showLiveBadge(false));
    }

    function initPage() {
      switch (CURRENT_PAGE) {
        case 'app': {
          // popstate covers Back/Forward, hashchange an address typed by hand;
          // appRoute skips whichever arrives second.
          window.addEventListener('popstate', () => appRoute());
          window.addEventListener('hashchange', () => appRoute());
          appRoute(true);
          syncUser();
          syncLiveBadge();
          cqInitPrint(appPrintTitle);
          break;
        }
        case 'chat':
          syncUser(); chatLoadContext(); chatInitMem(); syncLiveBadge();
          // Ready to type on a laptop; a phone keeps its keyboard down until tapped
          if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) document.getElementById('chat-input').focus();
          break;
        case 'onboarding': obInit(); break;
        case 'evaluation': startEval(); break;
        case 'quiz': ctInit(); break;
        case 'careerquiz': cqResume(); break;
        case 'ailoading': cqFinish(); break;
        case 'airesults': cqShowResults(); break;
        case 'auth': authInit(); break;
        case 'paywall': pwInit(); break;
      }
    }

    // ── Auth tabs ──
    function authTab(type) { authShow(type); }

    // ── Shared bits for account screens ──
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }
    function longDate(iso) {
      return new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
    }
    function setBusy(btn, busy) {
      btn.disabled = busy;
      btn.setAttribute('aria-busy', String(busy));
    }
    function val(id) { return document.getElementById(id).value; }

    // ── Auth: login / register (pages/auth.html) ──
    // Only students on an institute's list can register. Step 1 (register)
    // checks name + phone + institute ID. A new student then sets up their
    // account (details). A student who already has one, from another
    // institute, enters its password (link) and then sees their saved details,
    // already filled in (details, prefilled). After that, they log in with the
    // username.
    // An institute that takes join requests (the testing institute) lets
    // students who aren't on its list through the same steps; they get a
    // request instead (authNeedsApproval) and the paywall says it's waiting
    // for approval until an admin approves it.
    // An institute running a pilot (a free trial before it pays) lets them
    // through too, with access straight away (authPilot), while seats last.
    let authEntry = null;        // { full_name, phone_no, institute_code } once step 1 found them
    let authNeedsApproval = false; // step 1 said they aren't on the list: finishing sends a join request
    let authPilot = false;       // step 1 said they aren't on the list: finishing takes a trial seat
    let authLinked = null;       // after link: { student, access }
    let authResetToken = '';     // from #reset=<token> in the emailed link
    let authConfirmToken = '';   // from #confirm=<token> in the "Confirm your email" link

    function authInit() {
      const m = /^#reset=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
      if (m) {
        // Keep the token out of the address bar (and history) once read.
        authResetToken = m[1];
        try { history.replaceState(null, '', location.pathname + location.search + '#reset'); } catch (e) { }
      }
      const c = /^#confirm=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
      if (c) {
        authConfirmToken = c[1];
        try { history.replaceState(null, '', location.pathname + location.search + '#confirm'); } catch (e) { }
      }
      // Already logged in: the gate on the next page decides dashboard vs
      // paywall. Not for an emailed link: confirming works logged in too.
      if (isLoggedIn() && !authResetToken && !authConfirmToken) { redirect('dashboard'); return; }
      // The form on show is in the hash (#register, #forgot, #reset…), so
      // Back steps through the forms.
      window.addEventListener('popstate', () => authShow(authFromHash(), 'none'));
      ['det-password', 'det-confirm'].forEach(id =>
        document.getElementById(id).addEventListener('input', () => authCheckConfirm('det')));
      ['reset-new_password', 'reset-confirm'].forEach(id =>
        document.getElementById(id).addEventListener('input', () => authCheckConfirm('reset', 'reset-new_password')));
      authShow(authFromHash(), 'none');
    }

    // Live check under Confirm password. Quiet while what's typed is still the
    // start of the password; flags the first wrong character, confirms a match.
    function authCheckConfirm(prefix, pwId) {
      const pw = val(pwId || prefix + '-password'), confirm = val(prefix + '-confirm');
      const input = document.getElementById(prefix + '-confirm'), box = document.getElementById(prefix + '-confirm-error');
      const wrong = confirm !== '' && !pw.startsWith(confirm);
      const match = confirm !== '' && confirm === pw;
      input.classList.toggle('is-invalid', wrong);
      box.classList.toggle('is-ok', match);
      box.textContent = wrong ? "The passwords don't match." : match ? 'Passwords match.' : '';
    }

    const AUTH_FORMS = ['login', 'register', 'link', 'details', 'forgot', 'sent', 'reset', 'confirm'];
    function authFromHash() {
      const h = (location.hash || '').replace(/^#\/?/, '');
      return AUTH_FORMS.includes(h) ? h : 'login';
    }

    // Clears the alert box and every per-field error inside one form.
    function authReset(form, alertId) {
      document.getElementById(alertId).textContent = '';
      form.querySelectorAll('.form-error').forEach(e => { e.textContent = ''; e.classList.remove('is-ok'); });
      form.querySelectorAll('.is-invalid').forEach(e => e.classList.remove('is-invalid'));
    }

    // Shows one form; the Log in / Register tabs only show with theirs.
    // mode: 'push' (default) adds a history entry for it, 'replace' rewrites
    // the current one, 'none' leaves history alone (drawing what it says).
    function authShow(which, mode) {
      // Forms that need what an earlier step found fall back to that step
      // after a reload or a Back/Forward onto them.
      if ((which === 'link' || which === 'details') && !authEntry && !authLinked) { which = 'register'; mode = 'replace'; }
      if (which === 'reset' && !authResetToken) { which = 'forgot'; mode = 'replace'; }
      // Back/Forward onto an already-used confirm link: just log in.
      if (which === 'confirm' && !authConfirmToken && !document.getElementById('confirm-text').textContent) { which = 'login'; mode = 'replace'; }
      if (which === 'sent' && !document.getElementById('sent-text').textContent) { which = 'forgot'; mode = 'replace'; }
      if (mode !== 'none' && authFromHash() !== which) {
        try {
          history[mode === 'replace' ? 'replaceState' : 'pushState'](null, '',
            which === 'login' ? location.pathname + location.search : '#' + which);
        } catch (e) { }
      }
      document.querySelectorAll('.auth-tab').forEach((t, i) => t.classList.toggle('active', (i === 1) === (which === 'register')));
      AUTH_FORMS.forEach(k => { document.getElementById('auth-' + k).hidden = k !== which; });
      document.getElementById('auth-tabs').hidden = !(which === 'login' || which === 'register');
      document.getElementById('login-ok').textContent = '';
      // A password left showing shouldn't still be showing when its form returns.
      document.querySelectorAll('.password-toggle').forEach(b => togglePassword(b, true));
      const focus = id => { const el = document.getElementById(id); if (el) el.focus(); };
      if (which === 'login') focus('login-username');
      else if (which === 'register') focus('reg-full_name');
      else if (which === 'link') {
        authReset(document.getElementById('auth-link'), 'link-alert');
        focus('link-password');
      } else if (which === 'details') authFillDetails();
      else if (which === 'forgot') {
        authReset(document.getElementById('auth-forgot'), 'forgot-alert');
        const input = document.getElementById('forgot-username');
        if (!input.value) input.value = val('login-username').trim();
        input.focus();
      } else if (which === 'reset') {
        authReset(document.getElementById('auth-reset'), 'reset-alert');
        focus('reset-new_password');
      } else if (which === 'confirm' && authConfirmToken) authRunConfirm();
    }

    // Eye button beside a password input: flips it between dots and plain text.
    function togglePassword(btn, hide) {
      const input = btn.parentElement.querySelector('input');
      const show = hide ? false : input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show);
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }

    // Puts err under its field when the form has one, else in the alert box.
    function authFieldError(prefix, alertId, err) {
      const box = err.field && document.getElementById(prefix + '-' + err.field + '-error');
      if (box) {
        box.textContent = err.message;
        document.getElementById(prefix + '-' + err.field).classList.add('is-invalid');
        document.getElementById(prefix + '-' + err.field).focus();
      } else document.getElementById(alertId).textContent = err.message;
    }

    // After logging in (or registering): dashboard, or the paywall when the
    // account is inactive. `next` is where a new student goes once in.
    function authGo(r, next) {
      claimState(r.student.id);
      if (r.access.has_access) redirect(next || 'dashboard');
      else location.replace(routeTo('paywall') + (next ? '?next=' + next : ''));
    }

    function authSubmitLogin(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('login-btn');
      authReset(form, 'login-alert');
      setBusy(btn, true);
      CareerAPI.auth.login({ username: val('login-username'), password: val('login-password') }).then(r => {
        authGo(r);
      }, err => {
        setBusy(btn, false);
        document.getElementById('login-alert').textContent = err.message;
      });
    }

    // Step 1: on the list? New → details. Already has an account → link.
    function authSubmitCheck(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('reg-btn');
      authReset(form, 'reg-alert');
      const entry = {
        full_name: val('reg-full_name').trim(), phone_no: val('reg-phone_no').trim(),
        institute_code: val('reg-institute_code').trim().toUpperCase()
      };
      setBusy(btn, true);
      CareerAPI.auth.checkRegistration(entry).then(r => {
        setBusy(btn, false);
        authEntry = entry;
        authLinked = null;
        authNeedsApproval = !!r.needs_approval;
        authPilot = !!r.pilot;
        if (r.status === 'existing_account') {
          // Not sent for a join request or a trial (anyone could look it up by name + phone).
          document.getElementById('link-username').textContent = r.username || 'your existing username';
          document.getElementById('link-institute').textContent = entry.institute_code;
          document.getElementById('link-approval').hidden = !authNeedsApproval;
          document.getElementById('link-pilot').hidden = !authPilot;
          document.getElementById('auth-link').reset();
          authShow('link');
        } else {
          document.getElementById('auth-details').reset();
          authShow('details');
        }
      }, err => {
        setBusy(btn, false);
        authFieldError('reg', 'reg-alert', err);
      });
    }

    // Step 2 for a student who already has an account: its password links
    // this institute to it and logs them in. Their saved details come next.
    function authSubmitLink(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('link-btn');
      authReset(form, 'link-alert');
      setBusy(btn, true);
      CareerAPI.auth.linkInstitute(Object.assign({}, authEntry, { password: val('link-password') })).then(r => {
        setBusy(btn, false);
        authLinked = r;
        authShow('details', 'replace');
      }, err => {
        setBusy(btn, false);
        authFieldError('link', 'link-alert', err);
      });
    }

    // The details form: empty for a new account; after linking, filled from
    // the account with the username fixed and no password fields.
    function authFillDetails() {
      const form = document.getElementById('auth-details');
      authReset(form, 'det-alert');
      const s = authLinked && authLinked.student;
      const user = document.getElementById('det-username');
      user.readOnly = !!s;
      document.getElementById('det-passwords').hidden = !!s;
      document.getElementById('det-username-hint').hidden = !!s;
      document.getElementById('det-title').textContent = s ? 'Check your details' : 'Set up your account';
      const code = authEntry ? authEntry.institute_code : 'this institute';
      document.getElementById('det-sub').textContent = s
        ? (authNeedsApproval
          ? 'Your request to join ' + code + ' is sent. Change anything that\'s out of date.'
          : authPilot
            ? 'You\'ve joined ' + code + '\'s trial. Change anything that\'s out of date.'
            : (authEntry ? authEntry.institute_code : 'This institute') + ' is now added to your account. Change anything that\'s out of date.')
        : 'Registering ' + (authEntry ? authEntry.full_name + ' with ' + authEntry.institute_code : '') + '. You\'ll log in with this username and password.' +
          (authNeedsApproval ? ' You\'re not on ' + code + '\'s list, so your account will be activated once ' + code + ' approves your request.' : '') +
          (authPilot ? ' You\'re joining ' + code + '\'s trial, so you can start using Crackeer straight away. If ' + code +
            ' subscribes, you keep this account.' : '');
      document.getElementById('det-ok').textContent = s ? 'All the fields were automatically filled' : '';
      document.getElementById('det-btn').textContent = s ? 'Continue' : 'Create account';
      if (s) {
        user.value = s.username;
        document.getElementById('det-class').value = String(s.class || '');
        document.getElementById('det-board').value = s.board || '';
        document.getElementById('det-city').value = s.city || '';
        document.getElementById('det-email').value = s.email || '';
        document.getElementById('det-class').focus();
      } else user.focus();
    }

    function authSubmitDetails(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('det-btn');
      authReset(form, 'det-alert');
      const bad = (field, message) => authFieldError('det', 'det-alert', { field: field, message: message });
      const details = {
        class: Number(val('det-class')) || null, board: val('det-board') || null,
        city: val('det-city').trim(), email: val('det-email').trim() || null
      };
      if (!details.class) return bad('class', 'Pick your class.');
      if (!details.board) return bad('board', 'Pick your board.');
      if (!details.city) return bad('city', 'Please enter your city.');
      setBusy(btn, true);
      if (authLinked) {
        // Already logged in by the link step: save any changes, then go in.
        CareerAPI.me.update(details).then(r => {
          authGo({ student: r.student, access: authLinked.access });
        }, err => { setBusy(btn, false); authFieldError('det', 'det-alert', err); });
        return;
      }
      // Caught here only: the API takes a single password and never sees this.
      if (val('det-password') !== val('det-confirm')) {
        setBusy(btn, false);
        return bad('confirm', "The passwords don't match.");
      }
      CareerAPI.auth.register(Object.assign({}, authEntry, details,
        { username: val('det-username').trim(), password: val('det-password') })).then(r => {
        // New students fill in onboarding next, after the paywall if inactive.
        authGo(r, 'onboarding');
      }, err => {
        setBusy(btn, false);
        // Their list row changed under them (registered elsewhere, removed): start over.
        if (err.code === 'not_on_list' || err.code === 'already_registered' || err.code === 'account_exists' || err.code === 'request_pending' ||
            err.code === 'already_at_school' || (err.code === 'pilot_full' && !err.field)) {
          authEntry = null;
          authShow('register', 'replace');
          document.getElementById('reg-alert').textContent = err.message;
          return;
        }
        authFieldError('det', 'det-alert', err);
      });
    }

    // ── Auth: forgot password (pages/auth.html) ──
    // forgot (username) → link emailed to the account's confirmed address →
    // reset (#reset=<token>, new password) → log in. No confirmed email: the
    // institute asks us, and an admin sets a new password.
    function authSubmitForgot(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('forgot-btn');
      authReset(form, 'forgot-alert');
      const username = val('forgot-username').trim();
      if (!username) return authFieldError('forgot', 'forgot-alert', { field: 'username', message: 'Please enter your username.' });
      setBusy(btn, true);
      // The answer is the same whether or not a link went out, so the page
      // can't say which.
      CareerAPI.auth.forgotPassword({ username: username }).then(() => {
        setBusy(btn, false);
        document.getElementById('sent-text').textContent =
          "If this account has a confirmed email, we've sent a reset link to it. It works for 30 minutes, so check your spam folder if you can't find it.";
        authShow('sent');
      }, err => {
        setBusy(btn, false);
        authFieldError('forgot', 'forgot-alert', err);
      });
    }

    // #confirm=<token> from the "Confirm your email" link. Works logged in or
    // not (they may open it on another device).
    function authRunConfirm() {
      const title = document.getElementById('confirm-title'), text = document.getElementById('confirm-text');
      const next = document.getElementById('confirm-next');
      const token = authConfirmToken;
      authConfirmToken = '';
      title.textContent = 'Confirming your email…';
      text.textContent = '';
      next.hidden = true;
      const done = (ok, message) => {
        title.textContent = ok ? 'Email verified' : "We couldn't confirm your email";
        text.textContent = message;
        next.href = isLoggedIn() ? routeTo('dashboard') : 'auth.html';
        next.textContent = isLoggedIn() ? 'Go to your dashboard' : 'Log in';
        next.hidden = false;
      };
      if (!token) return done(false, 'This link is wrong or has expired. Ask for a new one from your account settings.');
      CareerAPI.auth.confirmEmail({ token: token }).then(
        () => done(true, "Thanks, your email is confirmed. If you ever forget your password, we can email you a reset link."),
        err => done(false, (err && err.message) || 'This link is wrong or has expired. Ask for a new one from your account settings.'));
    }

    function authSubmitReset(e) {
      e.preventDefault();
      const form = e.target, btn = document.getElementById('reset-btn');
      const password = val('reset-new_password');
      authReset(form, 'reset-alert');
      const bad = (field, message) => authFieldError('reset', 'reset-alert', { field: field, message: message });
      if (password.length < 8) return bad('new_password', 'Password must be at least 8 characters.');
      if (password.length > 200) return bad('new_password', 'Password must be at most 200 characters.');
      if (password !== val('reset-confirm')) return bad('confirm', "The passwords don't match.");
      setBusy(btn, true);
      CareerAPI.auth.resetPassword({ token: authResetToken, new_password: password }).then(() => {
        setBusy(btn, false);
        authResetToken = '';
        form.reset();
        authShow('login', 'replace');
        document.getElementById('login-password').value = '';
        document.getElementById('login-username').focus();
        document.getElementById('login-ok').textContent = 'Password changed. Log in with your new password.';
      }, err => {
        setBusy(btn, false);
        authFieldError('reset', 'reset-alert', err);
      });
    }

    // ── Paywall (pages/paywall.html) ──
    // Shown whenever the access check fails: no institute list the student is
    // on has a subscription covering today. Students don't pay here; their
    // school or institute subscribes, and the admin uploads its list.
    let pwNext = 'dashboard';

    function pwInit() {
      pwNext = new URLSearchParams(location.search).get('next') === 'onboarding' ? 'onboarding' : 'dashboard';
      pwRender();
    }

    function pwRender() {
      const root = document.getElementById('pw-root');
      root.innerHTML = '<div class="card-flat pw-center" role="status"><div class="spinner"></div><p>Checking your access…</p></div>';
      Promise.all([CareerAPI.me.get(), CareerAPI.me.access()]).then(([m, a]) => {
        root.innerHTML = a.has_access ? pwAllSet(a) : pwReason(m.student, a);
      }, err => {
        if (err.status === 401) { redirect('auth'); return; }
        root.innerHTML = '<section class="card-flat pw-center stack" role="alert"><h1 class="auth-title">We couldn\'t check your access</h1>' +
          '<p class="muted">' + esc(err.message) + '</p>' +
          '<div><button class="btn btn-primary" onclick="pwRender()">' + icon('refresh-cw') + 'Try again</button></div></section>';
      });
    }

    function pwReason(st, a) {
      const inst = a.institute ? esc(a.institute.name) : 'your school';
      // On no institute's list (they left, or were removed).
      if (a.reason === 'no_institute') {
        return '<section class="pw-reason" aria-labelledby="pw-title">' + illo('lock') +
          '<div class="stack-sm stack"><h1 class="auth-title" id="pw-title">' + esc(a.message) + '</h1>' +
          '<p class="muted">Hi ' + esc(st.full_name.split(' ')[0]) + '. Your account and everything in it are still here. ' +
          'Once your new institute adds you to their list, press Check again.</p>' +
          '<div class="cluster"><button class="btn btn-primary btn-sm" onclick="pwRender()">Check again</button></div></div></section>';
      }
      // They asked to join an institute they aren't on the list of.
      if (a.reason === 'pending_approval') {
        return '<section class="pw-reason" aria-labelledby="pw-title">' + illo('lock') +
          '<div class="stack-sm stack"><h1 class="auth-title" id="pw-title">' + esc(a.message) + '</h1>' +
          '<p class="muted">Hi ' + esc(st.full_name.split(' ')[0]) + '. You\'ve asked to join ' + (a.institute ? inst : 'your institute') +
          '. Your account will be activated as soon as your request is approved; then press Check again.</p>' +
          '<div class="cluster"><button class="btn btn-primary btn-sm" onclick="pwRender()">Check again</button></div></div></section>';
      }
      return '<section class="pw-reason" aria-labelledby="pw-title">' + illo('lock') +
        '<div class="stack-sm stack"><h1 class="auth-title" id="pw-title">' + esc(a.message) + '</h1>' +
        '<p class="muted">Hi ' + esc(st.full_name.split(' ')[0]) + '. Crackeer is free for you once ' + inst +
        ' subscribes. Ask them about it; as soon as they do, press Check again.</p>' +
        '<div class="cluster"><button class="btn btn-primary btn-sm" onclick="pwRender()">Check again</button></div></div></section>';
    }

    function pwContinue() {
      return '<button class="btn btn-primary" onclick="show(\'' + pwNext + '\')">' +
        (pwNext === 'onboarding' ? 'Set up my profile' : 'Go to my dashboard') + '</button>';
    }

    function pwAllSet(a) {
      const how = (a.institute ? esc(a.institute.name) : 'Your institute') + ' covers you until <b>' + longDate(a.ends_at) + '</b>.';
      return '<section class="card pw-center stack" aria-labelledby="pw-ok-title">' + illo('thumb-up', 'lg') +
        '<h1 class="auth-title" id="pw-ok-title">You\'re all set</h1><p class="muted">' + how + '</p>' + pwContinue() + '</section>';
    }

    // ── Settings: account and plan (app.html#/settings) ──
    // Name and phone come from the institute's list and can't change here;
    // email, class, board and city can.
    function syncSettings() {
      if (!window.CareerAPI) return;
      Promise.all([CareerAPI.me.get(), CareerAPI.me.access()]).then(([m, a]) => {
        const st = m.student;
        stStudent = st;
        document.getElementById('st-name').textContent = st.full_name + ' (shown on leaderboards as ' + st.leaderboard_name + ')';
        document.getElementById('st-username').textContent = st.username;
        document.getElementById('st-phone').textContent = st.phone_no;
        stRenderEmail(st);
        document.getElementById('st-email-edit').innerHTML = '';
        document.getElementById('st-institute').textContent = st.institute
          ? st.institute.name + ', ' + st.institute.institute_code
          : 'None';
        document.getElementById('st-class').textContent = profileSummary(st);
        document.getElementById('st-class-edit').innerHTML = '';
        document.getElementById('st-plan').innerHTML = a.has_access
          ? 'Covered by ' + esc(a.institute ? a.institute.name : 'your institute') + ' until ' + longDate(a.ends_at)
          : esc(a.message);
        document.getElementById('st-plan-badge').textContent = a.has_access ? 'Active' : 'Inactive';
      }, err => { if (err.status === 401) redirect('auth'); });
    }

    let stStudent = null;
    const ST_BOARDS = ['CBSE', 'ICSE', 'State Board'];

    // The email, with an "Email verified" badge once confirmed, else a
    // Confirm email button (the confirmation email only goes when they press
    // it). Forgot-password only works with a confirmed email.
    function stRenderEmail(st, note) {
      const el = document.getElementById('st-email');
      if (!st.email) { el.textContent = 'Not added. Add one, then confirm it, so you can reset your password.'; return; }
      el.innerHTML = esc(st.email) + ' ' + (st.email_verified
        ? '<span class="badge fit-strong">' + icon('check') + 'Email verified</span>'
        : '<button class="btn btn-secondary btn-sm" type="button" id="st-email-confirm" onclick="stConfirmEmail()">Confirm email</button>') +
        (note ? '<span class="field-hint" role="status" style="display:block">' + esc(note) + '</span>' : '');
    }

    function stConfirmEmail() {
      const btn = document.getElementById('st-email-confirm');
      setBusy(btn, true);
      CareerAPI.me.requestEmailConfirm().then(r => {
        if (r.status === 'already_verified') { syncSettings(); return; }
        stRenderEmail(stStudent, r.status === 'already_sent'
          ? 'We sent a link less than a minute ago. Check your inbox (and spam), or try again in a minute.'
          : 'We\'ve sent a link to ' + stStudent.email + '. Open it within 24 hours to confirm your email.');
      }, err => {
        setBusy(btn, false);
        stRenderEmail(stStudent, err.message);
      });
    }

    function stEditEmail() {
      const box = document.getElementById('st-email-edit');
      if (box.innerHTML) { box.innerHTML = ''; return; }
      box.innerHTML = '<form class="setting-edit st-edit" novalidate onsubmit="stSaveEmail(event)">' +
        '<div class="field"><label class="field-label" for="st-email-input">Email</label>' +
        '<input class="input" id="st-email-input" type="email" maxlength="254" autocomplete="email" aria-describedby="st-email-error" />' +
        '<p class="field-hint">Used to send you a reset link if you forget your password, once you\'ve confirmed it. Leave it blank to remove it.</p><div class="form-error" id="st-email-error"></div></div>' +
        '<div class="cluster"><button class="btn btn-primary btn-sm" id="st-email-btn" type="submit">Save email</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" onclick="stEditEmail()">Cancel</button></div></form>';
      const inp = document.getElementById('st-email-input');
      inp.value = stStudent && stStudent.email ? stStudent.email : '';
      inp.focus();
    }

    function stSaveEmail(e) {
      e.preventDefault();
      const btn = document.getElementById('st-email-btn');
      setBusy(btn, true);
      CareerAPI.me.update({ email: val('st-email-input').trim() || null }).then(() => {
        syncSettings();
      }, err => {
        setBusy(btn, false);
        document.getElementById('st-email-error').textContent = err.message;
      });
    }

    // "Class 10, CBSE, Mumbai" from a student (or profile), '' when missing.
    function profileSummary(p) {
      return p && p.class ? ['Class ' + p.class, p.board, p.city].filter(Boolean).join(', ') : '';
    }

    function stEditClass() {
      const box = document.getElementById('st-class-edit');
      if (box.innerHTML) { box.innerHTML = ''; return; }
      const p = stStudent || {};
      const opt = (v, label, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
      const chev = icon('chevron-down');
      box.innerHTML = '<form class="setting-edit st-edit" novalidate onsubmit="stSaveClass(event)"><div class="grid-3">' +
        '<div class="field"><label class="field-label" for="st-class-input">Class</label><div class="select-wrap"><select class="select" id="st-class-input">' +
        opt('10', 'Class 10', String(p.class || 10)) + opt('9', 'Class 9', String(p.class || 10)) + '</select>' + chev + '</div></div>' +
        '<div class="field"><label class="field-label" for="st-board-input">Board</label><div class="select-wrap"><select class="select" id="st-board-input">' +
        ST_BOARDS.map(b => opt(b, b, p.board || 'CBSE')).join('') + '</select>' + chev + '</div></div>' +
        '<div class="field"><label class="field-label" for="st-city-input">City</label><input class="input" id="st-city-input" maxlength="80" autocomplete="address-level2" /></div></div>' +
        '<div class="form-error" id="st-class-error"></div>' +
        '<div class="cluster"><button class="btn btn-primary btn-sm" id="st-class-btn" type="submit">Save</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" onclick="stEditClass()">Cancel</button></div></form>';
      document.getElementById('st-city-input').value = p.city || '';
      document.getElementById('st-class-input').focus();
    }

    function stSaveClass(e) {
      e.preventDefault();
      const btn = document.getElementById('st-class-btn');
      setBusy(btn, true);
      CareerAPI.me.update({
        class: Number(val('st-class-input')),
        board: val('st-board-input'),
        city: val('st-city-input').trim()
      }).then(() => {
        syncSettings();
        syncUser();
      }, err => {
        setBusy(btn, false);
        document.getElementById('st-class-error').textContent = err.message;
      });
    }

    // Sidebar name, avatar and class line from the logged-in account.
    function syncUser() {
      if (!window.CareerAPI) return;
      CareerAPI.me.get().then(m => {
        const n = document.querySelector('.user-name'), av = document.querySelector('.user-avatar');
        if (n) { n.textContent = m.student.full_name; n.title = m.student.full_name; }
        if (av) av.textContent = m.student.full_name.charAt(0).toUpperCase();
        const hi = document.getElementById('chat-hello-name');
        if (hi) hi.textContent = ' ' + m.student.full_name.split(' ')[0];
        // Home greets the student by name; it rendered before /me answered.
        dbFirstName = String(m.student.full_name || '').trim().split(/\s+/)[0] || '';
        const dbTitle = document.getElementById('db-title');
        if (dbFirstName && dbTitle && appView === 'dashboard') dbTitle.textContent = dbHello(appResults);
        const cls = document.getElementById('user-class');
        if (cls) { cls.textContent = profileSummary(m.student); cls.title = cls.textContent; }
      }, () => { });
    }

    // ── Onboarding steps ──
    let obCurrent = 1;
    const obTitles = ['About you', 'Your recent marks', 'What you enjoy', 'What you want from work'];
    const obSubs = ['So we can match careers to your board, medium and city.',
      'Optional. Percentages from your last exam help us suggest a stream. Skip any you don\'t know.',
      'Pick everything that sounds like you.', 'Last step. There are no wrong answers.'];
    function obShow(n) {
      document.getElementById('ob-step-' + obCurrent).hidden = true;
      obCurrent = Math.max(1, Math.min(4, n));
      document.getElementById('ob-step-' + obCurrent).hidden = false;
      document.getElementById('ob-count').textContent = 'Step ' + obCurrent + ' of 4';
      document.getElementById('ob-title').textContent = obTitles[obCurrent - 1];
      document.getElementById('ob-sub').textContent = obSubs[obCurrent - 1];
      document.getElementById('ob-bar').value = obCurrent;
      const dots = document.querySelectorAll('.dot');
      dots.forEach((d, i) => {
        d.className = 'dot' + (i < obCurrent - 1 ? ' done' : i === obCurrent - 1 ? ' active' : '');
        d.querySelector('.dot-mark').innerHTML = i < obCurrent - 1 ? icon('check') : String(i + 1);
        if (i === obCurrent - 1) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');
      });
      document.getElementById('ob-next').innerHTML = obCurrent === 4 ? 'Finish' : 'Next' + icon('arrow-right');
      stepSync(obCurrent > 1, '#/step/' + obCurrent);
    }
    // Selected chip labels in a chip grid.
    function obChips(id) {
      return [...document.querySelectorAll('#' + id + ' .chip.selected')].map(c => c.textContent.trim());
    }
    function obSetChips(id, values) {
      document.querySelectorAll('#' + id + ' .chip').forEach(c =>
        c.classList.toggle('selected', (values || []).indexOf(c.textContent.trim()) !== -1));
    }
    // The answers on step n, shaped for PUT /me/profile: only that step's keys.
    // Step 1's class, board and city were asked at registration; saving them
    // here updates the account.
    function obFields(n) {
      const f = {};
      if (n === 1) {
        f.class = Number(val('ob-class'));
        f.board = val('ob-board');
        f.medium = val('ob-medium');
        f.city = val('ob-city').trim() || null;
      } else if (n === 2) {
        const marks = {};
        document.querySelectorAll('#ob-step-2 [data-subject]').forEach(inp => {
          if (inp.value.trim() !== '') marks[inp.dataset.subject] = Number(inp.value);
        });
        f.marks = Object.keys(marks).length ? marks : null;
      } else if (n === 3) {
        f.favourite_subjects = obChips('ob-subjects');
        f.hobbies = obChips('ob-hobbies');
        f.dream_job = val('ob-dream').trim() || null;
      } else {
        f.career_preference = obChips('ob-pref')[0] || null;
        f.study_location = obChips('ob-loc')[0] || null;
      }
      return f;
    }
    // Fill the form from a saved profile, so coming back shows what was saved.
    function obFill(p) {
      if (!p) return;
      if (p.class) document.getElementById('ob-class').value = String(p.class);
      if (p.board) document.getElementById('ob-board').value = p.board;
      if (p.medium) document.getElementById('ob-medium').value = p.medium;
      document.getElementById('ob-city').value = p.city || '';
      document.querySelectorAll('#ob-step-2 [data-subject]').forEach(inp => {
        const m = p.marks && p.marks[inp.dataset.subject];
        inp.value = typeof m === 'number' ? m : '';
      });
      if (p.favourite_subjects) obSetChips('ob-subjects', p.favourite_subjects);
      if (p.hobbies) obSetChips('ob-hobbies', p.hobbies);
      document.getElementById('ob-dream').value = p.dream_job || '';
      if (p.career_preference) obSetChips('ob-pref', [p.career_preference]);
      if (p.study_location) obSetChips('ob-loc', [p.study_location]);
    }
    // Next saves the current step before moving on; Back doesn't save.
    function obStep(dir) {
      const btn = document.getElementById('ob-next'), errEl = document.getElementById('ob-error');
      // Not while a step is saving: the save moves on from the step it saved.
      if (btn.disabled) return;
      if (dir < 0) {
        // Back on step 1 leaves: to the chat when its profile gate sent the student here.
        if (obCurrent <= 1) stepExit(new URLSearchParams(location.search).get('next') === 'chat' ? 'chat' : 'dashboard');
        else obShow(obCurrent + dir);
        return;
      }
      const step = obCurrent;
      if (step === 2) {
        const bad = [...document.querySelectorAll('#ob-step-2 [data-subject]')].find(inp =>
          inp.value.trim() !== '' && !(Number(inp.value) >= 0 && Number(inp.value) <= 100));
        document.querySelectorAll('#ob-step-2 [data-subject]').forEach(inp => inp.classList.toggle('is-invalid', inp === bad));
        if (bad) { errEl.textContent = 'Marks must be between 0 and 100. Check ' + bad.dataset.subject + '.'; bad.focus(); return; }
      }
      errEl.textContent = '';
      setBusy(btn, true);
      CareerAPI.me.saveProfile(obFields(step)).then(() => {
        setBusy(btn, false);
        // Sent here by AI Chat's profile gate: go back to the chat, not on to the quiz
        if (step === 4) {
          const next = new URLSearchParams(location.search).get('next') === 'chat' ? 'chat' : 'evaluation';
          stepLeave(() => show(next));
          return;
        }
        // Browser Back during the save already moved the student elsewhere.
        if (obCurrent === step) obShow(step + 1);
      }, err => {
        setBusy(btn, false);
        errEl.textContent = err.message;
      });
    }
    // Called from the per-page init on onboarding.html. #/step/N reopens a step.
    function obInit() {
      const next = document.getElementById('ob-next');
      if (next) next.onclick = () => obStep(1);
      stepInit(() => { if (obCurrent <= 1) return false; obShow(obCurrent - 1); return true; });
      const m = /^#\/step\/([1-4])$/.exec(location.hash);
      obShow(m ? +m[1] : 1);
      // The saved profile arrives after the form is on screen; once the
      // student has typed or tapped anything, theirs wins.
      let touched = false;
      const root = document.getElementById('onboarding');
      ['input', 'change', 'click'].forEach(t => root.addEventListener(t, e => {
        if (e.target.closest('input, select, textarea, .chip')) touched = true;
      }, true));
      // Next waits for it: AI Chat's profile gate links straight to a later
      // step, and saving that step before the fill would blank saved answers.
      if (next) next.disabled = true;
      CareerAPI.me.profile().then(r => { if (!touched) obFill(r.profile); }, () => { })
        .finally(() => { if (next) next.disabled = false; });
    }

    // ── Chip single-select helper ──
    function chipOne(el, group) {
      el.closest('.chip-grid').querySelectorAll('.chip').forEach(c => c.classList.remove('selected'));
      el.classList.add('selected');
    }

    // ── Profile at a glance (evaluation.html) ──
    // Shows what onboarding saved, so the student can check it before the quiz.
    function startEval() {
      const box = document.getElementById('eval-body');
      CareerAPI.me.profile().then(r => {
        const p = r.profile;
        if (!p || !p.completed_at) { redirect('onboarding'); return; }
        const marks = p.marks ? Object.entries(p.marks).sort((a, b) => b[1] - a[1]) : [];
        const badges = list => (list && list.length) ? '<div class="cluster">' + list.map(x => '<span class="badge badge-outline">' + esc(x) + '</span>').join('') + '</div>' : '<p class="muted">None picked</p>';
        const row = (k, v) => v ? '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>' : '';
        const prefs = [p.career_preference, p.study_location ? 'Open to studying outside your city: ' + p.study_location : ''].filter(Boolean).join('. ');
        box.innerHTML =
          '<dl class="kv">' + row('Class', 'Class ' + p.class) + row('Board', p.board) + row('Medium', p.medium) + row('City', p.city) +
          (marks.length ? row('Best marks', marks[0][0] + ', ' + marks[0][1] + '%') : '') + '</dl><hr class="divider">' +
          '<div class="stack-sm stack"><p class="field-label">Subjects you like</p>' + badges(p.favourite_subjects) + '</div>' +
          '<div class="stack-sm stack"><p class="field-label">Hobbies</p>' + badges(p.hobbies) + '</div>' +
          (p.dream_job ? '<div class="stack-sm stack"><p class="field-label">Dream job</p><p>' + esc(p.dream_job) + '</p></div>' : '') +
          (prefs ? '<div class="stack-sm stack"><p class="field-label">Preferences</p><p>' + esc(prefs) + '</p></div>' : '');
      }, err => {
        if (err.status === 401) { redirect('auth'); return; }
        box.innerHTML = '<div class="alert alert-error" role="alert">' + esc(err.message) + '</div>';
      });
    }

    // ── Weekly aptitude contest (quiz.html) lives in scripts/contest.js ──

    // ── Filter chips ──
    function filterChip(el) {
      const bar = el.closest('.results-filter');
      bar.querySelectorAll('.filter-chip').forEach(c => {
        const on = c === el;
        c.classList.toggle('active', on);
        c.setAttribute('aria-checked', String(on));
      });
      rsFilter = el.dataset.cat || '';
      syncResults(true);
    }

    // ── Chat ──
    // The chatBot backend sits behind the /chat proxy in vercel.json, which
    // forwards the student cookie. A reply streams as Server-Sent Events:
    // optional sources, then delta… and done, or error. Completed turns stay
    // in page memory only and go back with every message; the backend keeps
    // no transcript. Only the deployed site can chat: locally there is no
    // proxy and the cookie belongs to careerapi.vercel.app.
    const CHAT_URL = '/chat/messages';
    // crypto.randomUUID needs a secure context (and Safari 15.4+); this runs
    // at load on every page, so a throw here would stop the rest of the file.
    // getRandomValues works everywhere, so build the v4 UUID from it instead.
    function newChatId() {
      if (window.crypto && crypto.randomUUID) {
        try { return crypto.randomUUID(); } catch (e) { }
      }
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
      return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
    }
    let chatId = newChatId();
    let chatHistory = [];
    let chatAbort = null;
    // True once the student is told to finish their profile; nothing sends until they do.
    let chatGated = false;

    function resetChat() {
      if (chatAbort) chatAbort.abort();
      chatAbort = null;
      chatId = newChatId();
      chatHistory = [];
      setChatBusy(false);
    }
    // While a reply streams the send button turns into a stop button.
    function setChatBusy(busy) {
      const send = document.getElementById('chat-send');
      if (!send) return;
      send.classList.toggle('busy', busy);
      send.setAttribute('aria-label', busy ? 'Stop reply' : 'Send message');
      chatSyncSend();
    }
    function chatSyncSend() {
      const send = document.getElementById('chat-send'), inp = document.getElementById('chat-input');
      if (send && inp) send.classList.toggle('idle', chatGated || (!chatAbort && !inp.value.trim()));
    }
    // The backend takes at most six exchanges, 2,000 characters per turn and
    // 12,000 in total, and rejects anything larger rather than truncating.
    function chatTurns() {
      const turns = chatHistory.slice(-12);
      while (turns.length && turns.reduce((n, t) => n + t.content.length, 0) > 12000) turns.splice(0, 2);
      return turns;
    }
    function chatError(status, code, message, missing) {
      const e = new Error(message);
      e.status = status; e.code = code;
      if (Array.isArray(missing)) e.missing = missing;
      return e;
    }

    async function streamChat(body, signal, on) {
      let res;
      try {
        res = await fetch(CHAT_URL, {
          method: 'POST', credentials: 'include', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        throw chatError(0, 'network_error', "Can't reach the server. Check your connection and try again.");
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        const err = data.error || {};
        throw chatError(res.status, err.code || 'server_error', err.message || 'Something went wrong. Please try again.', err.missing);
      }
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let buffer = '', finished = false;
      const frame = raw => {
        let name = 'message', data = '';
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) return;
        const payload = JSON.parse(data);
        if (name === 'sources') on.sources(payload.items || []);
        else if (name === 'delta') on.delta(payload.text || '');
        else if (name === 'done') finished = true;
        else if (name === 'error') throw chatError(200, payload.code || 'stream_error', payload.message || 'The reply stopped unexpectedly.');
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          buffer = buffer.replace(/\r/g, '');
          let i;
          while ((i = buffer.indexOf('\n\n')) >= 0) { frame(buffer.slice(0, i)); buffer = buffer.slice(i + 2); }
          if (done) break;
        }
        if (buffer.trim()) frame(buffer);
      } catch (err) {
        reader.cancel().catch(() => { });
        throw err;
      }
      if (!finished) throw chatError(200, 'stream_error', 'The reply stopped unexpectedly. Please try again.');
    }

    // Replies are text with light Markdown: escape first, then format.
    // Paragraphs, headings and bullet/numbered lists become real blocks so a
    // long answer reads like a document instead of one wall of <br>s.
    function renderReply(text) {
      const inline = s => esc(s)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/https:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, u =>
          '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>');
      let html = '', list = null, para = [];
      const flush = () => { if (para.length) { html += '<p>' + para.join('<br>') + '</p>'; para = []; } };
      const close = () => { if (list) { html += '</' + list + '>'; list = null; } };
      for (const line of text.split('\n')) {
        const t = line.trim();
        let m;
        if (!t) { flush(); close(); }
        else if ((m = t.match(/^#{1,6}\s+(.*)$/))) { flush(); close(); html += '<h4>' + inline(m[1]) + '</h4>'; }
        else if ((m = t.match(/^[*•-]\s+(.*)$/))) {
          flush();
          if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; }
          html += '<li>' + inline(m[1]) + '</li>';
        }
        else if ((m = t.match(/^(\d+)[.)]\s+(.*)$/))) {
          flush();
          // A blank line between items closes the list; keep the numbering going.
          if (list !== 'ol') { close(); html += '<ol start="' + m[1] + '">'; list = 'ol'; }
          html += '<li>' + inline(m[2]) + '</li>';
        }
        else { close(); para.push(inline(t)); }
      }
      flush(); close();
      return html;
    }
    function addSources(bubble, items) {
      const links = items.filter(s => /^https:\/\//.test(s.url || ''));
      if (!links.length) return;
      const box = document.createElement('div');
      box.className = 'msg-sources';
      links.forEach((s, i) => {
        const a = document.createElement('a');
        a.className = 'msg-source';
        a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.title = s.title || s.url;
        const n = document.createElement('b');
        n.textContent = i + 1;
        a.append(n, s.title || new URL(s.url).hostname);
        box.appendChild(a);
      });
      bubble.parentNode.insertBefore(box, bubble.nextSibling);
    }
    // Errors and notes go under the reply and its sources, above the time.
    // With onRetry the error also gets a Retry button.
    function addChatError(bubble, message, quiet, onRetry) {
      const box = document.createElement('div');
      box.className = quiet ? 'msg-note' : 'msg-error alert alert-error';
      const text = document.createElement('span');
      text.textContent = message;
      box.appendChild(text);
      if (onRetry) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary btn-sm msg-retry';
        btn.innerHTML = icon('refresh-cw') + '<span>Retry</span>';
        btn.onclick = onRetry;
        box.appendChild(btn);
      }
      bubble.parentNode.insertBefore(box, bubble.parentNode.querySelector('.msg-time'));
    }
    // Worth retrying: network drops, a broken stream, server or model trouble
    // and the short rate limit. Bad requests and the daily cap would just fail again.
    function chatRetryable(err) {
      if (err.code === 'daily_limit_reached') return false;
      return !(err.status >= 400 && err.status < 500) || err.status === 408 || err.status === 429 ||
        err.code === 'conversation_expired';
    }
    // Follow a streaming reply only while the student is already at the
    // bottom, so scrolling up to reread isn't yanked back down.
    function chatNearBottom(sc) { return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80; }
    function chatToBottom() {
      const sc = document.getElementById('chat-scroll');
      if (sc) sc.scrollTop = sc.scrollHeight;
    }
    function chatShowWelcome(show) {
      document.getElementById('chat-welcome').hidden = !show || chatGated;
      document.getElementById('chat-new').hidden = show || chatGated;
    }

    // retry = { text, failed }: resend text and swap out the failed reply,
    // keeping the student's question bubble and whatever is in the composer.
    async function sendChat(retry) {
      const inp = document.getElementById('chat-input');
      const msg = retry ? retry.text : inp.value.trim();
      if (!msg || chatAbort || chatGated) return;
      if (!retry) {
        inp.value = '';
        chatAutosize(inp);
      }
      inp.focus();
      chatShowWelcome(false);
      chatPlaceSave(false);
      // Only the latest failure can be retried; an older one would land out of order.
      document.querySelectorAll('#chat-messages .msg-retry').forEach(b => b.remove());
      if (retry) retry.failed.remove();
      else addMsg(msg, 'user');
      const bubble = addMsg('', 'ai');
      bubble.innerHTML = '<span class="msg-typing" aria-label="Thinking"><span></span><span></span><span></span></span>';
      chatToBottom();
      const sc = document.getElementById('chat-scroll');
      const controller = new AbortController();
      const id = chatId;
      let reply = '';
      chatAbort = controller;
      setChatBusy(true);
      try {
        await streamChat({ conversation_id: id, message: msg, history: chatTurns() }, controller.signal, {
          sources: items => addSources(bubble, items),
          delta: text => {
            const stick = chatNearBottom(sc);
            reply += text;
            bubble.innerHTML = renderReply(reply);
            chatLight(chatMentions(reply));
            if (stick) sc.scrollTop = sc.scrollHeight;
          }
        });
        addMentions(bubble, chatMentions(reply));
        // Only a finished reply joins the history; a stopped one is dropped.
        if (id === chatId) {
          chatHistory.push({ role: 'user', content: msg.slice(0, 2000) },
                           { role: 'assistant', content: reply.slice(0, 2000) });
        }
      } catch (err) {
        if (err.name === 'AbortError') {
          bubble.innerHTML = reply ? renderReply(reply) : '';
          addChatError(bubble, 'Reply stopped.', true);
          return;
        }
        if (err.status === 401) {
          // This fetch bypasses CareerAPI, so end the tab's session flag here
          // (as its http() does), or the login page would bounce straight back.
          try { sessionStorage.removeItem('careerai_session'); } catch (e) { }
          redirect('auth'); return;
        }
        if (err.status === 402) { redirect('paywall'); return; }
        if (err.code === 'profile_incomplete') {
          // The page's own check missed it (profile not loaded yet, or the
          // rules drifted): drop this exchange, keep the question, show the gate.
          const ai = bubble.closest('.msg'), question = ai.previousElementSibling;
          ai.remove();
          if (question && question.classList.contains('user')) question.remove();
          inp.value = msg;
          chatAutosize(inp);
          chatShowGate(err.missing || []);
          return;
        }
        bubble.innerHTML = reply ? renderReply(reply) : '';
        const failed = bubble.closest('.msg');
        const onRetry = chatRetryable(err) ? () => sendChat({ text: msg, failed: failed }) : null;
        if (err.code === 'conversation_expired') {
          chatId = newChatId();
          chatHistory = [];
          addChatError(bubble, "This chat expired, so I've started a new one. Tap Retry to ask again.", false, onRetry);
        } else {
          addChatError(bubble, err.message, false, onRetry);
        }
        chatToBottom();
      } finally {
        if (chatAbort === controller) { chatAbort = null; setChatBusy(false); }
        chatLight([]);
        // newChat() mid-reply has emptied the thread, so the save has nowhere to go
        if (bubble.isConnected) chatPlaceSave(true);
      }
    }

    // ── Save this chat ──
    // One click downloads the thread on screen as a PDF. The screen is the
    // source because chatHistory caps each turn at 2,000 characters and drops
    // old turns. The browser lays the copy out in a hidden frame and
    // html2canvas draws it page by page into jsPDF: jsPDF's own text can't
    // shape Hindi or draw emoji, a picture of the browser's text can. A
    // picture can't be selected or searched, so invisible text is laid over
    // each line (as in a scanned PDF) and clickable areas over the links.
    // Both libraries and the text font are vendored in assets/vendor/; jsPDF
    // and the font load into the page on first click, html2canvas into the
    // hidden frame on every save (see chatSavePdf for why).
    const CHAT_SAVE_SKIP = new Set(('a an the i me my mine we our you your is are am was be can could ' +
      'should would will shall do does did how what which who whom whose why when where there this that ' +
      'these those it its to for of in on at by with from about into after before and or but if so as ' +
      'tell know want need get pick choose select help please like really just some any more much many ' +
      'make hi hello hey ok okay thanks thank').split(' '));
    // The file name: the first few keywords the student asked about, e.g.
    // "Which stream should I pick after Class 10?" → "Stream Class 10".
    // Later questions only fill in when the first has under two keywords.
    function chatSaveTitle() {
      const words = [];
      for (const b of document.querySelectorAll('#chat-messages .msg.user .msg-bubble')) {
        if (words.length >= 2) break;
        words.push(...b.textContent.replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ').split(/\s+/)
          .filter(w => w && !CHAT_SAVE_SKIP.has(w.toLowerCase())));
      }
      words.splice(4);
      let title = words.map(w => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, 40).trim();
      if (words.length < 2) title = (title + ' Career Chat').trim();
      return title;
    }
    // Shows the button under the latest finished reply, or just removes it.
    function chatPlaceSave(show) {
      document.querySelectorAll('.msg-actions').forEach(n => n.remove());
      if (!show) return;
      const replies = [...document.querySelectorAll('#chat-messages .msg:not(.user) .msg-bubble')]
        .filter(b => b.textContent.trim());
      if (!replies.length) return;
      const row = document.createElement('div');
      row.className = 'msg-actions';
      const btn = document.createElement('button');
      btn.className = 'btn btn-ghost btn-sm msg-save';
      btn.setAttribute('aria-label', 'Save this chat as PDF');
      btn.innerHTML = icon('download') + '<span>Save this chat as PDF</span>';
      btn.onclick = () => chatSavePdf(btn);
      if (chatSaving) chatSaveBusy(btn, true);
      row.appendChild(btn);
      replies[replies.length - 1].closest('.msg-body').appendChild(row);
    }
    // A4 at 96 dpi: the copy is laid out 794px wide, and each PDF page holds
    // 1123px less 18mm (68px) top and bottom.
    const CHAT_PDF_W = 794, CHAT_PDF_PAGE = 1123 - 2 * 68, CHAT_PDF_MM = 210 / CHAT_PDF_W;
    let chatSaving = false;
    const chatScripts = {};
    function chatLoadScript(src) {
      return chatScripts[src] || (chatScripts[src] = new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = ok;
        // Forget a failed load so the next click tries again.
        s.onerror = () => { delete chatScripts[src]; s.remove(); fail(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      }));
    }
    function chatSaveBusy(btn, busy, label) {
      btn.disabled = busy;
      btn.querySelector('span').textContent = label || (busy ? 'Saving…' : 'Save this chat');
    }
    // The light palette of css/tokens.css, as literals: the copy is drawn in a
    // frame without the site's CSS, and stays light when the screen is dark.
    const CHAT_PDF_PAPER = '#f6f1e7';
    const CHAT_PDF_SPARKLES = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" ' +
      'stroke="#f6f1e7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 ' +
      '5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 ' +
      '0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/>' +
      '<path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/></svg>';
    // The standalone page the PDF is drawn from, or '' for an empty thread.
    // Same markup and look as the chat on screen (css/layouts.css, AI Chat):
    // avatars, outlined reply bubbles, dark user bubbles on the right.
    function chatSaveDoc(title) {
      const turns = [...document.querySelectorAll('#chat-messages .msg')].map(m => {
        const bubble = m.querySelector('.msg-bubble'), time = m.querySelector('.msg-time');
        const user = m.classList.contains('user');
        if (!bubble || !bubble.textContent.trim()) return '';
        const avatar = user
          ? '<div class="msg-avatar user-av">' + esc((m.querySelector('.msg-avatar') || {}).textContent || '?') + '</div>'
          : '<div class="msg-avatar ai-av">' + CHAT_PDF_SPARKLES + '</div>';
        // The numbered links under a reply, as on screen.
        const sources = [...m.querySelectorAll('.msg-sources a[href]')].map(a => {
          const n = a.querySelector('b'), label = a.textContent.slice(n ? n.textContent.length : 0);
          return '<a href="' + esc(a.href) + '">' + (n ? '<b>' + esc(n.textContent) + '</b>' : '') + esc(label) + '</a>';
        }).join('');
        // A user turn is plain text; a reply is already escaped by renderReply.
        return '<div class="msg' + (user ? ' user' : '') + '">' + avatar + '<div class="msg-body">' +
          '<div class="msg-bubble">' + (user ? esc(bubble.textContent) : bubble.innerHTML) + '</div>' +
          (sources ? '<div class="msg-sources">' + sources + '</div>' : '') +
          (time ? '<div class="msg-time">' + esc(time.textContent) + '</div>' : '') + '</div></div>';
      }).join('');
      if (!turns) return '';
      const date = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
      const font = (name, file, weight) => '@font-face{font-family:"' + name + '";font-weight:' + weight +
        ';src:url(' + new URL(BASE + 'assets/fonts/' + file, location.href).href + ')}';
      return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>' + esc(title) + '</title><style>' +
        font('Inter', 'inter-latin-wght.woff2', '100 900') + font('Fraunces', 'fraunces-latin-opsz.woff2', '100 900') +
        font('Space Grotesk', 'space-grotesk-latin-700.woff2', 700) +
        '*{box-sizing:border-box;margin:0}html{background:' + CHAT_PDF_PAPER + '}' +
        'body{padding:0 60px 1px;font:15px/1.55 Inter,"Segoe UI",system-ui,-apple-system,"Noto Sans Devanagari",sans-serif;' +
        'color:#1d1b18;overflow-wrap:anywhere}' +
        'header{padding-bottom:12px;margin-bottom:24px;border-bottom:1.5px solid #ddd3c1}' +
        '.logo{font:800 22px/1 Fraunces,Georgia,serif;letter-spacing:-.02em}.logo span{color:#e0482b}' +
        'h1{font:800 20px/1.1 Fraunces,Georgia,serif;letter-spacing:-.01em;margin-top:14px}' +
        '.meta{margin-top:4px;font-size:13px;color:#675f53}' +
        '.thread{display:grid;gap:20px}' +
        '.msg{display:flex;gap:10px;align-items:flex-start;min-width:0}.msg.user{flex-direction:row-reverse}' +
        '.msg-avatar{width:32px;height:32px;flex:0 0 auto;border-radius:50%;display:flex;align-items:center;justify-content:center}' +
        '.ai-av{background:#1d1b18}' +
        '.user-av{background:#9ad1f5;color:#1d1b18;border:1.5px solid #1d1b18;font:700 14px/1 Fraunces,Georgia,serif}' +
        '.msg-body{display:grid;gap:6px;min-width:0;max-width:620px}.msg.user .msg-body{justify-items:end}' +
        '.msg-bubble{padding:12px 14px;border-radius:14px 14px 14px 4px;background:#fffdf8;border:1.5px solid #ddd3c1;min-width:0}' +
        '.msg.user .msg-bubble{background:#1d1b18;color:#f6f1e7;border-color:#1d1b18;border-radius:14px 14px 4px 14px;white-space:pre-wrap}' +
        '.msg-bubble>*+*{margin-top:8px}' +
        '.msg-bubble ul{padding-left:1.1em;display:grid;gap:4px}.msg-bubble ol{padding-left:40px}' +
        '.msg-bubble h4{font:600 16px/1.1 Fraunces,Georgia,serif;letter-spacing:-.01em}' +
        '.msg-bubble code{font-family:ui-monospace,Consolas,monospace;font-size:.9em}' +
        'a{color:#b2341a;text-underline-offset:.18em}' +
        // The underline is a border: html2canvas draws a 13px link's
        // underline through the middle of the text.
        '.msg-sources{display:grid;justify-items:start;gap:6px;font-size:13px}' +
        '.msg-sources a{text-decoration:none;border-bottom:1px solid #b2341a;line-height:1.35}' +
        '.msg-sources b{font-family:"Space Grotesk",Inter,sans-serif;margin-right:6px}' +
        '.msg-time{font-size:12px;color:#675f53}' +
        'footer{margin-top:24px;font-size:13px;color:#675f53;text-align:center}' +
        '</style></head><body><header><div class="logo">Crackeer<span>.</span></div>' +
        '<h1>' + esc(title) + '</h1><div class="meta">AI Chat · ' + esc(date) + '</div></header>' +
        '<main class="thread">' + turns + '</main>' +
        '<footer>AI can make mistakes, so double-check admissions and fees.</footer></body></html>';
    }
    // Page breaks go under the lowest line or block that still fits, so no
    // line of text is sliced in two; only a block taller than a page is cut.
    function chatPdfPages(doc) {
      const height = doc.documentElement.scrollHeight;
      const stops = [...doc.querySelectorAll('header, .msg, .msg-bubble > *, .msg-bubble li, .msg-bubble, .msg-sources a, .msg-time, footer')]
        .map(n => n.getBoundingClientRect().bottom);
      // A tall user message is one block, so let it break between its lines.
      doc.querySelectorAll('.msg.user .msg-bubble').forEach(t => {
        const range = doc.createRange();
        range.selectNodeContents(t);
        [...range.getClientRects()].forEach(r => stops.push(r.bottom));
      });
      const pages = [];
      for (let top = 0; top < height - 1;) {
        let cut = top + CHAT_PDF_PAGE;
        if (cut >= height) cut = height;
        else {
          const fit = stops.filter(b => b > top + 1 && b <= cut);
          if (fit.length) cut = Math.max(...fit);
        }
        cut = Math.ceil(cut);
        pages.push({ top: Math.floor(top), bottom: cut });
        top = cut;
      }
      return pages;
    }
    // What assets/vendor/pdf-text-font.js has no glyph for, such as emoji;
    // the picture still shows it, the text layer leaves it out.
    const CHAT_PDF_NO_GLYPH = /[^ -~ -ɏऀ-ॿ᳐-᳿ -⁯₠-⃏℀-⅟←-⇿−꣠-ꣿ]/gu;
    // The copy's text as one run per line, with where the browser drew it.
    // Words a gap apart join with a space, pieces that touch (a bold word
    // and its comma) join without, and a wide gap (name … time) splits.
    function chatPdfLines(doc) {
      const lines = [], range = doc.createRange();
      const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let line = null;
      for (let node; (node = walk.nextNode());) {
        const size = parseFloat(doc.defaultView.getComputedStyle(node.parentElement).fontSize);
        for (const m of node.data.matchAll(/\S+/g)) {
          const text = m[0].replace(CHAT_PDF_NO_GLYPH, '');
          if (!text) continue;
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const r = range.getClientRects()[0];
          if (!r || !r.width) continue;
          const gap = line ? r.left - line.right : 0;
          if (line && line.size === size && Math.abs(r.top - line.top) < 2 && gap > -1 && gap < size) {
            line.text += (gap > 1 ? ' ' : '') + text;
            line.right = r.right;
          } else {
            lines.push(line = { text, size, left: r.left, right: r.right, top: r.top, height: r.height });
          }
        }
      }
      return lines;
    }
    async function chatSavePdf(btn) {
      if (chatSaving) return;
      const title = chatSaveTitle();
      const html = chatSaveDoc(title);
      if (!html) return;
      chatSaving = true;
      chatSaveBusy(btn, true);
      // Off screen at the page's real width: html2canvas draws what the frame
      // lays out, so a 0×0 frame would come out blank.
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + CHAT_PDF_W + 'px;height:' + CHAT_PDF_PAGE + 'px;border:0';
      try {
        await Promise.all([
          chatLoadScript(BASE + 'assets/vendor/jspdf.umd.min.js'),
          chatLoadScript(BASE + 'assets/vendor/pdf-text-font.js'),
          new Promise(ok => { frame.onload = ok; frame.srcdoc = html; document.body.appendChild(frame); })
        ]);
        const doc = frame.contentDocument;
        // html2canvas runs inside the frame, not on the page. It finds each
        // line's baseline by measuring an <img> in its own document, and the
        // site's img { display: block } (css/base.css) throws that off: every
        // line came out a few px low, list numbers sat above their items and
        // the last line of a page was cut in two.
        await new Promise((ok, fail) => {
          const s = doc.createElement('script');
          s.src = new URL(BASE + 'assets/vendor/html2canvas.min.js', location.href).href;
          s.onload = ok;
          s.onerror = () => fail(new Error('Could not load html2canvas'));
          doc.head.appendChild(s);
        });
        if (doc.fonts) {
          await Promise.all(['400 15px Inter', '700 15px Inter', '800 20px Fraunces', '700 13px "Space Grotesk"']
            .map(f => doc.fonts.load(f).catch(() => {})));
          await doc.fonts.ready;
        }
        const height = doc.documentElement.scrollHeight;
        frame.style.height = height + 'px';
        const pages = chatPdfPages(doc);
        const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
        const k = CHAT_PDF_MM, margin = 68 * k;
        // One canvas per page: a single tall one passes Safari's canvas size
        // limit after a few pages. 3× is about 290 dpi, sharp when zoomed or
        // printed, and a page (2382×2961) stays well under that limit. PNG,
        // not JPEG: JPEG blurs and rings around the edges of letters.
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const canvas = await frame.contentWindow.html2canvas(doc.body, {
            x: 0, y: p.top, width: CHAT_PDF_W, height: p.bottom - p.top,
            scrollX: 0, scrollY: 0, windowWidth: CHAT_PDF_W, windowHeight: height,
            scale: 3, backgroundColor: CHAT_PDF_PAPER, logging: false
          });
          if (i) pdf.addPage();
          // The paper colour runs into the margins too, like the site's page.
          pdf.setFillColor(CHAT_PDF_PAPER);
          pdf.rect(0, 0, 210, 297, 'F');
          pdf.addImage(canvas, 'PNG', 0, margin, 210, (p.bottom - p.top) * k, undefined, 'FAST');
          if (pages.length > 1) {
            pdf.setFontSize(8);
            pdf.setTextColor(103, 95, 83);
            pdf.text((i + 1) + ' / ' + pages.length, 105, 297 - margin / 2, { align: 'center' });
          }
        }
        // The text is a picture now, so lay the same words over it unseen,
        // each line stretched to the width the browser gave it, for copy
        // and search. Its baseline sits about 4/5 down the line's box.
        pdf.addFileToVFS('chat-text.ttf', window.CHAT_PDF_FONT);
        pdf.addFont('chat-text.ttf', 'chat-text', 'normal');
        pdf.setFont('chat-text', 'normal');
        chatPdfLines(doc).forEach(l => {
          const i = pages.findIndex(p => l.top + l.height / 2 >= p.top && l.top + l.height / 2 < p.bottom);
          if (i < 0) return;
          pdf.setPage(i + 1);
          pdf.setFontSize(l.size * k * 72 / 25.4);
          // A lone vowel sign has no width in the font; don't scale by 1/0.
          const width = pdf.getTextWidth(l.text);
          pdf.text(l.text, l.left * k, margin + (l.top + l.height * 0.8 - pages[i].top) * k, {
            renderingMode: 'invisible',
            horizontalScale: width > 0 ? (l.right - l.left) * k / width : 1
          });
        });
        // And clickable areas over the links.
        doc.querySelectorAll('a[href]').forEach(a => {
          [...a.getClientRects()].forEach(r => {
            const i = pages.findIndex(p => r.top >= p.top && r.top < p.bottom);
            if (i < 0) return;
            pdf.setPage(i + 1);
            pdf.link(r.left * k, margin + (r.top - pages[i].top) * k, r.width * k, r.height * k, { url: a.href });
          });
        });
        pdf.save(title + '.pdf');
        chatSaveBusy(btn, false);
      } catch (err) {
        console.error(err);
        chatSaveBusy(btn, false, "Couldn't save · Try again");
      } finally {
        frame.remove();
        chatSaving = false;
        // A reply that finished meanwhile moved the button; free the new one.
        document.querySelectorAll('.msg-save').forEach(b => { if (b !== btn) chatSaveBusy(b, false); });
      }
    }
    function chatSendOrStop() {
      if (chatAbort) chatAbort.abort();
      else sendChat();
    }
    // Enter sends; Shift+Enter (or an IME composition) adds a new line.
    function chatKey(e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(); }
    }
    function chatAutosize(el) {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
      el.style.overflowY = el.scrollHeight > el.clientHeight ? 'auto' : 'hidden';
      chatSyncSend();
    }
    // The chat lives only in this page, so a new chat is emptying the thread,
    // bringing the welcome back and starting a new conversation id.
    function newChat() {
      resetChat();
      document.getElementById('chat-messages').innerHTML = '';
      chatShowWelcome(true);
      document.getElementById('chat-input').focus();
    }
    function sendSug(el) {
      chatAsk(el.dataset.ask || el.querySelector('.chat-sug-text').textContent);
    }
    function chatAsk(question) {
      document.getElementById('chat-input').value = question;
      sendChat();
    }

    // ── What the counsellor knows ──
    // On a chat's first message the chatBot fetches the student's profile and
    // top career matches (careerAPI GET /userContext), so the welcome line
    // and the side panel show that data and nothing the bot never sees (the
    // RIASEC scores stay out). Each fact can ask about itself, and its terms
    // are what a reply is searched for to light it up.
    let chatFacts = [];
    const CHAT_MEM_PHONE = '(max-width: 640px)';

    function chatLoadContext() {
      if (!window.CareerAPI) return;
      Promise.all([
        // undefined = the fetch failed, which says nothing about the profile
        CareerAPI.me.profile().then(r => r.profile || null, () => undefined),
        CareerAPI.me.latestCareerQuiz().then(r => r.result, () => null)
      ]).then(([fetched, run]) => {
        const p = fetched || null;
        const careers = run && run.results && Array.isArray(run.results.top_careers)
          ? run.results.top_careers.slice(0, 5) : [];
        chatFacts = chatBuildFacts(p, careers);
        chatRenderWelcome(p, careers);
        chatRenderMem(p, careers);
        // On a failed fetch the chatBot's own check still stands guard.
        const missing = fetched === undefined ? [] : chatProfileMissing(p);
        if (missing.length) chatShowGate(missing);
      });
    }

    // ── Profile gate ──
    // AI Chat needs every onboarding answer except dream job and career
    // preference. The chatBot enforces the same rule (profile_incomplete,
    // with the same keys); this copy lets the page say so before the
    // student types. [key, label, onboarding step]
    const CHAT_PROFILE_FIELDS = [
      ['class', 'class', 1], ['board', 'board', 1], ['medium', 'medium', 1], ['city', 'city', 1],
      ['marks', 'marks', 2], ['favourite_subjects', 'favourite subjects', 3], ['hobbies', 'hobbies', 3],
      ['study_location', 'study location preference', 4]
    ];
    function chatProfileMissing(p) {
      const empty = v => v == null || (typeof v === 'string' && !v.trim()) ||
        (typeof v === 'object' && !(Array.isArray(v) ? v.length : Object.keys(v).length));
      return CHAT_PROFILE_FIELDS.map(f => f[0]).filter(k => !p || empty(p[k]));
    }
    function chatShowGate(missing) {
      const fields = CHAT_PROFILE_FIELDS.filter(f => missing.includes(f[0]));
      const labels = fields.map(f => f[1]);
      const list = labels.length > 1 ? labels.slice(0, -1).join(', ') + ' and ' + labels[labels.length - 1] : labels[0];
      chatGated = true;
      // Naming all eight would read as a form dump; a bare profile just gets asked for
      document.getElementById('chat-gate-text').textContent =
        !list || fields.length === CHAT_PROFILE_FIELDS.length
          ? 'Fill in your profile so I can give you advice that fits you.'
          : 'I need a few more details to give you advice that fits you. Add your ' + list + '.';
      // Start at the first step with a gap; onboarding comes back here when done
      document.getElementById('chat-gate-btn').href =
        routeTo('onboarding') + '?next=chat#/step/' + (fields.length ? fields[0][2] : 1);
      document.getElementById('chat-gate').hidden = false;
      chatShowWelcome(false);
      const inp = document.getElementById('chat-input');
      inp.disabled = true;
      inp.placeholder = 'Complete your profile to start chatting';
      chatSyncSend();
    }

    function chatBuildFacts(p, careers) {
      const facts = [];
      const add = (key, icon, label, ask, terms, extra) =>
        facts.push(Object.assign({ key, icon, label, ask, terms: terms.filter(Boolean) }, extra));
      // chip: the shorter wording a welcome prompt shows; it still sends ask
      careers.forEach((c, i) => add('career:' + c.title, '', c.title,
        i === 0 ? 'Why is ' + c.title + ' my top match?' : 'Is ' + c.title + ' a good option for me?',
        [c.title], { badge: c.match_pct != null ? Math.round(c.match_pct) + '%' : '', rank: i + 1,
          chip: 'Why ' + c.title.split(' / ')[0] + '?' }));
      if (p) {
        add('class', '', 'Class ' + p.class + (p.board ? ' · ' + p.board : ''),
          p.class >= 10 ? 'Which stream should I pick after Class 10?' : 'What should I focus on in Class 9?',
          ['Class ' + p.class, p.board], { chip: p.class >= 10 ? 'Which stream after Class 10?' : 'What to focus on in Class 9?' });
        const a = /^[aeiou]/i.test(p.dream_job || '') ? 'an ' : 'a ';
        if (p.dream_job) add('dream', '', 'Dream: ' + p.dream_job, 'How do I become ' + a + p.dream_job + '?', [p.dream_job],
          { chip: 'How to become ' + a + p.dream_job });
        (p.favourite_subjects || []).forEach(s =>
          add('subj:' + s, '', 'Loves ' + s, 'Which careers use ' + s + '?', [s], { chip: 'Careers that use ' + s }));
        (p.hobbies || []).forEach(h =>
          add('hob:' + h, '', h, 'Can ' + h + ' become a career for me?', [h]));
        if (p.city) add('city', '', p.city, 'What are good colleges near ' + p.city + '?', [p.city],
          { chip: 'Best colleges near ' + p.city });
      }
      return facts;
    }

    // The welcome stays small: one sentence of what the counsellor knows,
    // with the facts in it highlighted, and four prompts of one shape. The
    // prompts are the facts' own questions, topped up from the defaults.
    const CHAT_SUGS = [
      ['', 'Which colleges are best for me?'],
      ['', 'Which stream should I choose?'],
      ['', 'What should I start doing this year?'],
      ['', 'What careers fit my personality?']
    ];
    function chatRenderWelcome(p, careers) {
      const line = document.getElementById('chat-insight'), sugs = document.getElementById('chat-sugs');
      if (!line || !sugs) return;
      const parts = [];
      const text = t => parts.push(document.createTextNode(t));
      const hl = (t, cls) => {
        const b = document.createElement('b');
        b.className = 'chat-hl' + (cls ? ' ' + cls : '');
        b.textContent = t;
        parts.push(b);
      };
      const subj = p && (p.favourite_subjects || [])[0], top = careers[0];
      if (p) {
        text("You're a ");
        hl('Class ' + p.class + (p.board ? ' · ' + p.board : ''));
        text(' student');
        if (p.city) { text(' in '); hl(p.city); }
        if (subj) { text(' who loves '); hl(subj); }
        text(top ? ', and your top match is ' : '.');
      } else if (top) text('Your top match is ');
      if (top) {
        hl(top.title);
        if (top.match_pct != null) { text(' at '); hl(Math.round(top.match_pct) + '%', 'chat-hl-pct'); }
        text('.');
      }
      if (parts.length) {
        line.replaceChildren(...parts);
        // Each highlight underlines itself in turn, as if being read out
        line.querySelectorAll('.chat-hl').forEach((b, i) => { b.style.animationDelay = (0.45 + i * 0.18) + 's'; });
        const all = document.createElement('button');
        all.className = 'btn btn-ghost btn-sm chat-insight-more';
        all.textContent = 'See all I know';
        all.onclick = () => chatMemOpen(true);
        line.appendChild(all);
      }

      const asks = [];
      const kind = k => chatFacts.find(f => f.key.split(':')[0] === k);
      [kind('career'), kind('class'), kind('city'), kind('dream') || kind('subj')].forEach(f => {
        if (f) asks.push([f.icon, f.ask, f.chip]);
      });
      CHAT_SUGS.forEach(s => { if (asks.length < 4 && !asks.some(a => a[1] === s[1])) asks.push(s); });
      sugs.replaceChildren(...asks.slice(0, 4).map(([icon, ask, chip], i) => {
        const b = document.createElement('button');
        b.className = 'chat-sug';
        b.title = ask;
        b.dataset.ask = ask;
        b.style.animationDelay = (0.3 + i * 0.07) + 's';
        b.onclick = () => sendSug(b);
        const ic = document.createElement('span');
        ic.className = 'icon-tile chat-sug-icon';
        ic.innerHTML = window.icon(['route', 'graduation-cap', 'map-pin', 'sparkles'][i] || 'sparkles');
        const t = document.createElement('span');
        t.className = 'chat-sug-text';
        t.textContent = chip || ask;
        b.append(ic, t);
        return b;
      }));
    }

    function chatRenderMem(p, careers) {
      const body = document.getElementById('chat-mem-body');
      if (!body) return;
      body.innerHTML = '';
      const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
      };
      const section = title => {
        const s = el('section', 'chat-mem-sec');
        s.appendChild(el('div', 'chat-mem-sec-title', title));
        body.appendChild(s);
        return s;
      };
      const empty = (sec, text, label, page) => {
        const box = el('div', 'chat-mem-empty');
        const b = el('button', 'btn btn-ghost btn-sm', label);
        b.onclick = () => navTo(page);
        box.append(el('p', '', text), b);
        sec.appendChild(box);
      };
      const tags = (sec, title, items, prefix) => {
        if (!items || !items.length) return;
        const wrap = el('div', 'chat-mem-tags');
        items.forEach(t => {
          const tag = el('span', 'chat-mem-tag', t);
          if (prefix) tag.dataset.fact = prefix + t;
          wrap.appendChild(tag);
        });
        sec.append(el('div', 'chat-mem-tags-title', title), wrap);
      };

      // The collapsed card's subtitle is the short version of what's inside
      const sub = document.getElementById('chat-mem-sub');
      if (sub) sub.textContent = [profileSummary(p), careers.length ? careers.length + ' career matches' : '']
        .filter(Boolean).join(' · ') || 'Shared with me at the start of each chat';
      body.appendChild(el('p', 'chat-mem-note', 'Shared with me at the start of each chat'));

      const you = section('You');
      if (!p) {
        empty(you, "I don't know your class or interests yet, so my advice will be general.", 'Fill in your profile', 'onboarding');
      } else {
        const rows = el('div', 'chat-mem-rows');
        [
          ['', 'Class', 'Class ' + p.class, 'class'],
          ['', 'Board', p.board, 'class'],
          ['', 'Medium', p.medium],
          ['', 'City', p.city, 'city'],
          ['', 'Dream job', p.dream_job, 'dream'],
          ['', 'Prefers', p.career_preference],
          ['', 'Study away?', p.study_location]
        ].forEach(([icon, k, v, fact]) => {
          if (!v) return;
          const row = el('div', 'chat-mem-row');
          if (fact) row.dataset.fact = fact;
          row.append(el('span', 'chat-mem-row-key', k), el('span', 'chat-mem-row-val', v));
          rows.appendChild(row);
        });
        you.appendChild(rows);
        tags(you, 'Favourite subjects', p.favourite_subjects, 'subj:');
        tags(you, 'Hobbies', p.hobbies, 'hob:');
        const marks = p.marks && Object.entries(p.marks);
        if (marks && marks.length) tags(you, 'Last exam marks', marks.map(([s, n]) => s + ' ' + n));
      }

      const matches = section('Your top career matches');
      if (!careers.length) {
        empty(matches, "You haven't taken the career quiz, so I don't know your matches yet.", 'Take the career quiz', 'careerquiz');
      } else {
        careers.forEach((c, i) => {
          const pct = Math.max(0, Math.min(100, Math.round(c.match_pct || 0)));
          const row = el('div', 'chat-mem-career' + (i === 0 ? ' top' : ''));
          row.dataset.fact = 'career:' + c.title;
          const name = el('div', 'chat-mem-career-name');
          name.append(el('span', '', c.title), el('b', '', pct + '%'));
          const track = el('div', 'chat-mem-career-track');
          const fill = el('div', 'chat-mem-career-fill');
          fill.style.width = pct + '%';
          track.appendChild(fill);
          const info = el('div', 'chat-mem-career-info');
          info.append(name, track);
          row.append(info);
          matches.appendChild(row);
        });
      }
    }

    // The panel is a drawer behind the header's brain button at every width
    // (a bottom sheet on phones), and starts shut so the profile only shows
    // when asked for.
    function chatMemOpen(open) {
      const btn = document.getElementById('chat-mem-btn');
      document.body.classList.toggle('chat-mem-open', open);
      if (btn) btn.setAttribute('aria-expanded', String(open));
      if (open) document.querySelector('.chat-mem-close').focus();
      else if (btn && document.activeElement && document.activeElement.closest('.chat-mem')) btn.focus();
    }
    function chatInitMem() {
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && document.body.classList.contains('chat-mem-open')) chatMemOpen(false);
      });
      // Crossing into the phone layout swaps the side drawer for a bottom
      // sheet; shut it rather than let one animate into the other
      window.matchMedia(CHAT_MEM_PHONE).addEventListener('change', () => chatMemOpen(false));
    }

    // The facts a reply talks about, by whole-phrase match. Terms under four
    // letters ("Art") are skipped: they hit too many unrelated words.
    function chatMentions(text) {
      const hit = term => {
        if (term.length < 4) return false;
        const t = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp('(^|[^\\p{L}\\p{N}])' + t + '(?=$|[^\\p{L}\\p{N}])', 'iu').test(text);
      };
      return chatFacts.filter(f => f.terms.some(hit));
    }
    // While a reply streams, the panel items it mentions glow, and the brain
    // button pulses so a shut drawer still shows it's being used.
    function chatLight(facts) {
      let any = false;
      document.querySelectorAll('.chat-mem [data-fact]').forEach(n => {
        const lit = facts.some(f => f.key === n.dataset.fact);
        n.classList.toggle('lit', lit);
        any = any || lit;
      });
      ['chat-mem', 'chat-mem-btn'].forEach(id => {
        const n = document.getElementById(id);
        if (n) n.classList.toggle('lit', any);
      });
    }
    // Under a finished reply: "Mentions your" and the facts it named. Tapping
    // one shows it in the panel.
    function addMentions(bubble, facts) {
      if (!facts.length) return;
      const box = document.createElement('div');
      box.className = 'msg-mentions';
      const label = document.createElement('span');
      label.className = 'msg-mentions-label';
      label.textContent = 'Mentions your';
      box.appendChild(label);
      facts.slice(0, 5).forEach(f => {
        const b = document.createElement('button');
        b.className = 'pill msg-mention';
        b.textContent = stripEmoji(f.label.replace(/^(Dream|Loves):? /, ''));
        b.onclick = () => chatMemShow(f.key);
        box.appendChild(b);
      });
      bubble.parentNode.insertBefore(box, bubble.parentNode.querySelector('.msg-time'));
    }
    function chatMemShow(key) {
      chatMemOpen(true);
      const nodes = [...document.querySelectorAll('.chat-mem [data-fact]')].filter(n => n.dataset.fact === key);
      if (!nodes.length) return;
      nodes[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      nodes.forEach(n => {
        n.classList.remove('flash');
        void n.offsetWidth;  // restart the animation on a second tap
        n.classList.add('flash');
      });
    }
    // Returns the bubble so a streaming reply can fill it in.
    function addMsg(text, type) {
      const wrap = document.getElementById('chat-messages');
      const div = document.createElement('div');
      div.className = 'msg' + (type === 'user' ? ' user' : '');
      const avatar = document.createElement('div');
      avatar.className = 'msg-avatar ' + (type === 'ai' ? 'msg-avatar-ai msg-ai-avatar' : 'avatar msg-user-avatar');
      const me = document.querySelector('.user-avatar');
      if (type === 'ai') avatar.innerHTML = icon('sparkles');
      else avatar.textContent = (me && me.textContent.trim()) || '?';
      avatar.setAttribute('aria-hidden', 'true');
      const body = document.createElement('div');
      body.className = 'msg-body';
      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.textContent = text;
      const time = document.createElement('div');
      time.className = 'msg-time';
      time.textContent = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
      body.append(bubble, time);
      div.append(avatar, body);
      wrap.appendChild(div);
      return bubble;
    }

    // ── Toggle ──

    // ══════════════════════════════════════════════════════════════
    // CAREER INTEREST QUIZ  (RIASEC)
    //
    // The questions, scoring, career matching and result assembly all live
    // in riasec_engine.js, which every page loads before this file; it
    // matches against RIASEC_CAREERS, loaded from careerAPI by loadCareers().
    // Keeping them there means the Node test harness in tests/ scores answers
    // with exactly the same code the browser runs.
    //
    // Function names are unchanged from the previous five-trait version so
    // the router in show() and the onclick handlers in the page markup did
    // not have to change.
    // ══════════════════════════════════════════════════════════════

    // cqOrder holds the shuffled question/option layout for this run
    // (product rules 2 & 3). It is seeded and saved with the session so
    // going Back re-renders the exact layout the student answered on.
    let cqIdx = 0, cqAnswers = [], cqOrder = null;

    // Display step → original question index.
    function cqQuestionAt(step) {
      const qi = cqOrder ? cqOrder.questionOrder[step] : step;
      return { qi: qi, q: RS_QUESTIONS[qi] };
    }

    // Sends a logged-out visitor to the login page. Resolves true if they may
    // stay. The flag isLoggedIn() reads is per tab, so a new tab with a valid
    // session cookie has no flag yet: ask the server (GET /me sets it) before
    // treating the student as logged out.
    function requireLogin() {
      if (isLoggedIn()) return Promise.resolve(true);
      const out = () => { show('auth'); return false; };
      if (!window.CareerAPI) return Promise.resolve(out());
      return CareerAPI.me.get().then(() => true, out);
    }

    // Called from any page ("Take the quiz" / "Retake") — clears the old run
    // and hands off to career_quiz.html, which renders the first question.
    function cqStart() {
      requireLogin().then(ok => { if (ok) cqBegin(); });
    }
    function cqBegin() {
      cqIdx = 0;
      cqAnswers = [];
      cqOrder = rsBuildOrder();
      saveState({
        cqIdx: 0, cqAnswers: [], cqOrder: cqOrder,
        appResults: null, isDemo: true, localRunAt: null
      });
      // From the evaluation interstitial the quiz takes its place in history.
      show('careerquiz', CURRENT_PAGE === 'evaluation');
    }

    // Entry point for career_quiz.html — restore progress and draw the question
    function cqResume() {
      const s = loadState();
      cqAnswers = Array.isArray(s.cqAnswers) ? s.cqAnswers : [];
      // Rebuild from the saved seed rather than trusting the saved arrays,
      // so a stale or hand-edited session can never map answers onto the
      // wrong options.
      cqOrder = s.cqOrder && typeof s.cqOrder.seed === 'number'
        ? rsBuildOrder(s.cqOrder.seed)
        : rsBuildOrder();
      // A fresh order (no cqStart() in this tab) is saved at once, or a
      // reload would reshuffle and cqIdx would point at different questions.
      if (!s.cqOrder) saveState({ cqOrder: cqOrder });
      cqIdx = typeof s.cqIdx === 'number' ? s.cqIdx : 0;
      if (cqIdx < 0 || cqIdx >= RS_QUESTIONS.length) cqIdx = 0;
      // Browser Back goes to the previous question; the session, not the
      // hash, decides where the student is, so the hash can't skip questions.
      stepInit(() => { if (cqIdx <= 0) return false; cqPrev(); return true; });
      cqRender();
    }

    function cqRender() {
      const { qi, q } = cqQuestionAt(cqIdx);
      const order = cqOrder.optionOrder[qi];
      const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
      const total = RS_QUESTIONS.length;

      document.getElementById('cq-num').textContent = 'Question ' + (cqIdx + 1) + ' of ' + total;
      // The area tag is a neutral topic label — it never names the RIASEC
      // dimension being measured (product rule 1).
      document.getElementById('cq-area').textContent = stripEmoji(q.area);
      const bar = document.getElementById('cq-bar');
      bar.max = total; bar.value = cqIdx;
      // On the first question the arrow leaves the quiz (cqBack).
      document.getElementById('cq-back-btn').setAttribute('aria-label', cqIdx > 0 ? 'Previous question' : 'Leave the quiz');
      document.getElementById('cq-q').textContent = q.q;

      // How many answers this question accepts (doc section 3).
      const hint = document.getElementById('cq-hint');
      hint.className = 'cq-hint field-hint';
      hint.textContent = q.maxSelect > 1 ? 'Pick up to ' + q.maxSelect + '.' : 'Pick 1.';
      optsEl0().classList.remove('shake');

      const optsEl = optsEl0();
      optsEl.innerHTML = '';

      // Options are rendered in shuffled order; dataset.orig carries the
      // ORIGINAL index so scoring never depends on display position.
      order.forEach((origIdx, pos) => {
        const opt = q.opts[origIdx];
        const d = document.createElement('button');
        d.type = 'button';
        d.className = 'option cq-opt';
        d.dataset.orig = origIdx;
        d.setAttribute('aria-pressed', 'false');
        d.innerHTML = '<span class="option-letter cq-letter" data-letter="' + letters[pos] + '">' + letters[pos] +
          '</span><span class="option-text"></span>';
        // textContent, not innerHTML — option text contains quotes and
        // question marks and should never be parsed as markup.
        d.querySelector('.option-text').textContent = opt.text;
        d.onclick = () => cqToggle(d, q.maxSelect);
        optsEl.appendChild(d);
      });

      // Restore previous selections when going back.
      const prev = cqAnswers[qi];
      if (prev && Array.isArray(prev.indices)) {
        [...optsEl.querySelectorAll('.cq-opt')].forEach(el => {
          if (prev.indices.indexOf(parseInt(el.dataset.orig, 10)) !== -1) cqSelect(el, true);
        });
      }
      stepSync(cqIdx > 0, '#/q/' + (cqIdx + 1));
    }

    function optsEl0() { return document.getElementById('cq-opts'); }
    function cqSelect(el, on) {
      const l = el.querySelector('.cq-letter');
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', String(on));
      l.innerHTML = on ? icon('check') : l.dataset.letter;
    }

    // Toggle an option, enforcing the per-question cap. At the cap the
    // oldest selection drops out, so tapping a third option feels
    // responsive instead of silently doing nothing.
    function cqToggle(el, maxSelect) {
      if (el.classList.contains('selected')) { cqSelect(el, false); return; }
      const chosen = [...document.querySelectorAll('#cq-opts .cq-opt.selected')];
      if (chosen.length >= maxSelect) cqSelect(chosen[0], false);
      cqSelect(el, true);
    }

    // True while a question slides out. cqIdx has already moved on but the
    // old options are still on screen, so Next/Back wait until it lands.
    let cqSliding = false;

    // "Next →" — collects the selected options then advances
    function cqNextQ() {
      if (cqSliding) return;
      const { qi, q } = cqQuestionAt(cqIdx);
      const selected = [...document.querySelectorAll('#cq-opts .cq-opt.selected')];

      // Require at least one selection
      if (!selected.length) {
        const opts = optsEl0(), hint = document.getElementById('cq-hint');
        opts.classList.remove('shake');
        requestAnimationFrame(() => opts.classList.add('shake'));
        hint.className = 'cq-hint form-error';
        hint.innerHTML = icon('circle-alert') + 'Pick at least one answer to continue.';
        return;
      }

      const indices = selected.map(el => parseInt(el.dataset.orig, 10));
      // Stored against the ORIGINAL question index, so cqAnswers stays
      // parallel to RS_QUESTIONS whatever order they were shown in.
      cqAnswers[qi] = {
        q: q.q,
        indices: indices,
        answers: indices.map(i => q.opts[i].text)
      };

      cqIdx++;
      saveState({ cqIdx: cqIdx, cqAnswers: cqAnswers });
      // Last question → hand off to ai_loading.html, which runs the analysis
      if (cqIdx >= RS_QUESTIONS.length) { stepLeave(() => redirect('ailoading')); return; }
      cqSlide('next');
    }

    // The header arrow: the previous question, or out of the quiz from the
    // first one, back to wherever the student started it from.
    function cqBack() {
      if (cqSliding) return;
      if (cqIdx <= 0) stepExit('dashboard'); else cqPrev();
    }

    function cqPrev() {
      if (cqSliding || cqIdx <= 0) return;
      cqIdx--;
      saveState({ cqIdx: cqIdx });
      cqSlide('prev');
    }

    function cqSlide(dir) {
      const wrap = document.getElementById('cq-question-wrap');
      const outX = dir === 'next' ? '-24px' : '24px';
      wrap.style.cssText = 'opacity:0;transform:translateX(' + outX + ');transition:opacity .16s,transform .16s;'; // motion only
      cqSliding = true;
      setTimeout(() => {
        wrap.style.transform = 'translateX(' + (dir === 'next' ? '24px' : '-24px') + ')';
        cqRender();
        cqSliding = false;
        requestAnimationFrame(() => {
          wrap.style.cssText = 'opacity:1;transform:translateX(0);transition:opacity .22s,transform .22s;';
        });
      }, 160);
    }

    // Entry point for ai_loading.html — answers arrive via sessionStorage
    async function cqFinish() {
      const s = loadState();
      cqAnswers = Array.isArray(s.cqAnswers) ? s.cqAnswers : [];
      // Landed here directly, or came back after the run was scored: never
      // score (and save) the same answers twice.
      if (!cqAnswers.length) { redirect(s.appResults ? 'airesults' : 'careerquiz'); return; }
      document.querySelectorAll('.al-step').forEach(el => alStep(el.id, 'pending'));
      alStep('al-step1', 'loading');
      await cqRunAI();
    }

    function cqDelay(ms) { return new Promise(r => setTimeout(r, ms)); }

    // One AI-loading step: pending (waiting), loading (working), done.
    function alStep(id, state) {
      const el = document.getElementById(id);
      el.className = 'al-step ' + state;
      el.querySelector('.al-step-icon').innerHTML = state === 'done' ? icon('check')
        : state === 'loading' ? '<span class="spinner spinner-sm" aria-hidden="true"></span>' : '<span class="al-pending" aria-hidden="true"></span>';
      const sr = el.querySelector('.visually-hidden');
      if (sr) sr.textContent = state === 'done' ? 'Done' : state === 'loading' ? 'In progress' : 'Waiting';
    }

    async function cqRunAI() {
      const t0 = Date.now();
      // ── DEMO MODE ONLY ──────────────────────────────────────────
      // The RIASEC engine produces every result on device. No network call
      // is made and no API key is read.
      const scoring = rsScore(cqAnswers, RS_QUESTIONS);
      alStep('al-step1', 'done'); alStep('al-step2', 'loading');
      const results = rsBuildResults(scoring, RIASEC_CAREERS);
      alStep('al-step2', 'done'); alStep('al-step3', 'loading');

      // The scoring stays on device; only the finished run is saved to the
      // student's account, so it comes back on their next login.
      const top = results.top_careers[0];
      const pct = {};
      RS_DIMS.forEach(d => { pct[d] = Math.round(scoring.pct[d]); });
      saveState({
        // The answers travel on in quizRun; clearing them marks this run scored.
        cqAnswers: [], cqIdx: 0,
        appResults: results,
        isDemo: true,
        riasecScores: {
          pct: scoring.pct,
          code: scoring.code,
          confidence: scoring.confidence
        },
        quizRun: top ? {
          riasec_pct: pct, riasec_code: scoring.code, confidence: scoring.confidence,
          top_career: top.title, results: results, answers: cqAnswers,
          engine_version: RS_ENGINE_VERSION
        } : null,
        // A run with no match can't be saved (the API needs a top_career),
        // so cqLoadSaved must not swap it for an older run from the server.
        localRunAt: top ? null : Date.now()
      });
      await alSave(t0);
    }

    // Save the scored run, keep the steps on screen for at least 1.2 s in total,
    // and offer a retry if the save fails. The run also waits in state.quizRun,
    // so "See my results" is safe: the results page retries the save.
    async function alSave(t0) {
      const ok = await cqSaveRun();
      const wait = 1200 - (Date.now() - (t0 || Date.now()));
      if (wait > 0) await cqDelay(wait);
      if (ok === false) {
        alStep('al-step3', 'pending');
        document.getElementById('al-step3').classList.add('failed');
        document.getElementById('al-title').textContent = 'We couldn\'t save your report';
        document.getElementById('al-sub').textContent = 'Your answers are safe on this device.';
        document.getElementById('al-error').hidden = false;
        return;
      }
      alStep('al-step3', 'done');
      redirect('airesults');
    }
    function alRetry() {
      document.getElementById('al-error').hidden = true;
      document.getElementById('al-step3').classList.remove('failed');
      alStep('al-step3', 'loading');
      document.getElementById('al-title').textContent = 'Building your report';
      document.getElementById('al-sub').textContent = 'This takes a few seconds.';
      alSave(Date.now());
    }

    // POST /me/career-quiz, which also sets the student's career (career
    // leaderboards group by it). Until it succeeds the run waits in
    // state.quizRun and the results page tries again.
    function cqSaveRun() {
      const run = loadState().quizRun;
      if (!run || !isLoggedIn() || !CareerAPI.me.saveCareerQuiz) return Promise.resolve();
      return CareerAPI.me.saveCareerQuiz(run).then(() => { saveState({ quizRun: null, isDemo: false }); return true; }, () => false);
    }

    // The pages that show results fetch the student's latest saved run on
    // every load, so a quiz taken on another device shows up here on the next
    // refresh. A run this tab hasn't managed to save yet is newer than the
    // server's, so it's kept (and saved first). If the fetch fails, or the
    // student has no saved run, whatever this tab has is shown.
    function cqLoadSaved() {
      if (!['app', 'airesults'].includes(CURRENT_PAGE) ||
        !window.CareerAPI || !CareerAPI.me.latestCareerQuiz) return Promise.resolve();
      return cqSaveRun().then(() => {
        if (loadState().quizRun) return;
        return CareerAPI.me.latestCareerQuiz().then(r => {
          const run = r.result;
          if (!run) return;
          const localAt = loadState().localRunAt;
          if (localAt && !(Date.parse(run.created_at) > localAt)) return;
          saveState({
            appResults: run.results,
            isDemo: false,
            localRunAt: null,
            riasecScores: { pct: run.riasec_pct, code: run.riasec_code, confidence: run.confidence }
          });
          appResults = run.results;
        }, () => { });
      });
    }


    // Rehydrated on every page load so the dashboard/results/progress
    // pages in app.html can read the last quiz run.
    let appResults = loadState().appResults || null;

    // A saved run keeps the shortlist it was given on the day of the quiz.
    // Re-matching it here (career list loaded, saved run fetched) means a fix
    // to the shortlist rules reaches students without a retake. The engine
    // leaves the run alone if it is from an older question set or its top
    // career would change. Only this device's copy is updated.
    function cqRerankSaved() {
      const saved = loadState().appResults;
      if (!saved || typeof rsRerankResults !== 'function') return;
      const fresh = rsRerankResults(saved, RIASEC_CAREERS);
      if (fresh === saved) return;
      saveState({ appResults: fresh });
      appResults = fresh;
    }

    // Entry point for career_results.html
    function cqShowResults() {
      const s = loadState();
      if (!s.appResults) { redirect('careerquiz'); return; }  // no run to show
      cqRenderResults(s.appResults, s.isDemo !== false);
      cqInitPrint();
      // The greeting and the PDF name need the student; the report shows
      // without them until /me answers, and stays that way if it fails.
      const me = window.CareerAPI && CareerAPI.me.get
        ? CareerAPI.me.get().then(m => {
          cqStudent = m.student;
          const desc = document.getElementById('air-personality-desc');
          if (desc) desc.textContent = cqGreeting(s.appResults.personality_desc || '', cqStudent);
        }, () => { })
        : Promise.resolve();
      // Career Matches → Download Report lands here with ?print=1. The flag
      // is dropped first so a reload or Back doesn't reopen the dialog. The
      // dialog waits for /me (at most 2 s) so the PDF carries the name.
      if (new URLSearchParams(location.search).get('print') === '1') {
        try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { }
        Promise.race([me, new Promise(r => setTimeout(r, 2000))])
          .then(() => setTimeout(cqSavePdf, 300));  // let fonts and the bars settle first
      }
    }

    // Career Matches → Download Report: the report is the results page, which
    // already has a print layout, so open it and start Save as PDF there.
    function cqDownloadReport() {
      if (!appResults) { cqStart(); return; }
      location.href = routeTo('airesults') + '?print=1';
    }

    // Roadmap → Export PDF. The @media print block hides the app chrome, so
    // only the open roadmap goes on paper.
    function rmExportPdf() {
      if (!document.querySelector('#rm-timeline .rr-stage')) {
        alert('Pick a career with a roadmap first.');
        return;
      }
      cqSavePdf();
    }

    // The suggested PDF filename on app.html, e.g. Crackeer-Roadmap-Civil-Engineer.
    function appPrintTitle() {
      const page = document.querySelector('.page.active');
      if (page && page.id === 'roadmap') {
        const career = document.getElementById('rm-career').textContent
          .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return 'Crackeer-Roadmap-' + (career || cqDateStamp());
      }
      return 'Crackeer-' + cqDateStamp();
    }

    // Shown over a result saved by the previous question set (riasec-1),
    // which can't be re-scored because the questions changed.
    function cqRetakeNotice() {
      return '<svg class="icon" aria-hidden="true"><use href="' + SPRITE + '#i-info"/></svg><div class="stack-sm stack">' +
        '<p><span class="alert-title">This result is from the older quiz.</span> The new quiz takes about 10 minutes and matches you with more careers, including new ones in AI, space, climate and biotech.</p>' +
        '<div><button class="btn btn-secondary btn-sm" onclick="cqStart()">Retake the quiz</button></div></div>';
    }

    // ── Save the report as a PDF ───────────────────────────────────────────
    // Deliberately the browser's own print-to-PDF rather than a canvas/PDF
    // library: no third-party script has to be fetched (so it works offline
    // and nothing about the report leaves the device), the text in the PDF stays
    // selectable and searchable, and it costs one function. The layout rules
    // live in the @media print block in style.css.
    function cqSavePdf() {
      if (typeof window.print !== 'function') return;
      window.print();  // the user picks "Save as PDF" as the destination
    }

    function cqDateStamp(sep) {
      const d = new Date(), p = n => String(n).padStart(2, '0');
      return [d.getFullYear(), p(d.getMonth() + 1), p(d.getDate())].join(sep || '-');
    }

    // The logged-in student on career_results.html, once GET /me answers.
    // The report greets them by name and the PDF is named after them.
    let cqStudent = null;

    // "You enjoy…" → "Hi Devesh (devesh), you enjoy…". The plain description
    // when the student isn't known yet; nothing when there's no description.
    function cqGreeting(desc, student) {
      const first = String((student && student.full_name) || '').trim().split(/\s+/)[0];
      const user = String((student && student.username) || '').trim();
      if (!desc || !first || !user) return desc || '';
      // "You" → "you", but an acronym such as "AI" stays as it is.
      const lead = /^[A-Z][^A-Z]/.test(desc) ? desc[0].toLowerCase() + desc.slice(1) : desc;
      return 'Hi ' + first + ' (' + user + '), ' + lead;
    }

    // Suggested "Save as PDF" name, e.g. Crackeer-Career-Report-devesh-2026-12-04.
    function cqReportTitle(student) {
      const user = String((student && student.username) || '')
        .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      return 'Crackeer-Career-Report-' + (user ? user + '-' : '') + cqDateStamp();
    }

    // Wired once when the results page renders, so Ctrl+P / ⌘P and the
    // button produce the same document. app.html wires it too, with
    // appPrintTitle() naming the file.
    function cqInitPrint(titleFn) {
      const dateEl = document.getElementById('air-print-date');
      if (dateEl) {
        dateEl.textContent = new Date().toLocaleDateString(undefined,
          { day: 'numeric', month: 'long', year: 'numeric' });
      }

      let prevTheme = null, prevTitle = null;

      function before() {
        if (prevTheme === null) {
          prevTheme = document.documentElement.getAttribute('data-theme') || 'light';
          prevTitle = document.title;
        }
        // The dark palette prints as a wall of ink and eats a cartridge, so
        // borrow the light one while the dialog is open.
        document.documentElement.setAttribute('data-theme', 'light');
        // Chrome and Edge seed the "Save as PDF" filename from the title.
        document.title = titleFn ? titleFn() : cqReportTitle(cqStudent);
      }

      function restore() {
        if (prevTheme === null) return;
        document.documentElement.setAttribute('data-theme', prevTheme);
        document.title = prevTitle;
        prevTheme = prevTitle = null;
      }

      window.addEventListener('beforeprint', before);
      window.addEventListener('afterprint', restore);
      // Safari does not fire afterprint on every path; there the print media
      // query turning false is the reliable signal.
      const mq = window.matchMedia && window.matchMedia('print');
      if (mq && mq.addEventListener) {
        mq.addEventListener('change', e => { if (e.matches) before(); else restore(); });
      }
    }

    function cqRenderResults(data, isDemo) {
      appResults = data; // make available to dashboard, results, progress pages
      document.getElementById('air-personality-type').textContent = data.personality_type || 'Your career report';
      document.getElementById('air-personality-desc').textContent = cqGreeting(data.personality_desc || '', cqStudent);
      document.getElementById('air-stream-val').textContent = cqStreamLabel(data);
      document.getElementById('air-stream-reason').textContent = data.stream_reason || '';
      const demoBadge = document.getElementById('air-demo-badge');
      if (demoBadge) demoBadge.hidden = !isDemo;

      cqRenderRiasec(data.riasec);
      cqRenderDomains(data.riasec && data.riasec.domains);
      cqRenderStreams(data.streams);

      const notice = document.getElementById('air-retake');
      if (notice) {
        const current = rsIsCurrentResult(data);
        notice.hidden = current;
        notice.innerHTML = current ? '' : cqRetakeNotice();
      }

      const list = document.getElementById('air-careers');
      list.innerHTML = '';
      if (!(data.top_careers || []).length) {
        list.innerHTML = '<p class="muted">None of them is a strong match yet. ' +
          '<button class="btn btn-ghost btn-sm no-print" onclick="navTo(\'explorer\')">Explore every career</button></p>';
        return;
      }
      const joint = rsJointTop(data.top_careers);
      data.top_careers.forEach((c, i) => {
        const card = document.createElement('article');
        card.className = 'card stack-sm stack air-career-card';
        card.innerHTML =
          '<div class="card-head"><h3 class="card-title air-career-name"></h3><span class="cluster">' +
          (joint >= 2 && i < joint ? '<span class="badge badge-accent">Joint top match</span>' : '') +
          '<span class="badge air-fit-label ' + fitClass(c.match_pct) + '"></span></span></div>' +
          '<p class="card-sub air-career-field"></p><p class="air-career-why"></p>' +
          '<div class="cluster"><span class="badge badge-outline air-career-stream"></span>' + (c.salary ? '<span class="small air-career-salary"></span>' : '') + '</div>';
        card.querySelector('.air-career-name').textContent = c.title;
        card.querySelector('.air-fit-label').textContent = fitLabel(c.match_pct);
        card.querySelector('.air-career-field').textContent = c.field || '';
        card.querySelector('.air-career-why').textContent = c.why || '';
        card.querySelector('.air-career-stream').textContent = c.stream || 'Any stream';
        if (c.salary) card.querySelector('.air-career-salary').textContent = c.salary;
        list.appendChild(card);
      });
    }

    // The recommended stream in words ("Science with Maths (PCM)"), not just its key.
    function cqStreamLabel(data) {
      const top = (data.streams || []).find(x => x.key === data.stream_recommendation || x.token === data.stream_recommendation);
      return top ? top.label : (data.stream_recommendation || '');
    }

    // ── The four streams, ranked (rsRankStreams) ──────────────────────────
    // One bar per stream plus the reason in words. Hidden for a result saved
    // before streams were ranked.
    function cqRenderStreams(streams) {
      const wrap = document.getElementById('air-streams-wrap');
      const el = document.getElementById('air-streams');
      if (!wrap || !el) return;
      el.innerHTML = '';
      wrap.hidden = !(streams && streams.length);
      (streams || []).forEach(s => {
        const row = document.createElement('div');
        row.className = 'air-stream-row stack-xs stack';
        row.innerHTML = '<div class="bar-row"><span class="bar-row-label air-stream-row-name"></span>' +
          '<progress class="progress progress-ink" max="100" value="' + Number(s.score || 0) + '">' + Number(s.score || 0) + '</progress>' +
          '<span class="bar-row-value">' + Number(s.score || 0) + '</span></div><p class="small muted air-stream-row-reason"></p>';
        row.querySelector('.air-stream-row-name').textContent = s.label;
        row.querySelector('.air-stream-row-reason').textContent = s.reason || '';
        el.appendChild(row);
      });
    }

    // ── The worlds the student picked (Part 2 of the quiz) ─────────────────
    // Hidden for a result saved before the domain questions existed.
    const AIR_DOMAIN_ICON = { digital: 'sparkles', machines: 'settings', money: 'briefcase', people: 'user', life: 'star', planet: 'map-pin', built: 'school', media: 'newspaper' };
    function cqRenderDomains(domains) {
      const wrap = document.getElementById('air-domains-wrap');
      const el = document.getElementById('air-domains');
      if (!wrap || !el) return;
      el.innerHTML = '';
      wrap.hidden = !(domains && domains.length);
      (domains || []).forEach(d => {
        const chip = document.createElement('span');
        chip.className = 'badge badge-outline air-domain-chip';
        chip.innerHTML = icon(AIR_DOMAIN_ICON[d.key] || 'sparkles');
        chip.append(stripEmoji(d.label));
        el.appendChild(chip);
      });
    }

    // ── The RIASEC profile block (doc section 15) ───────────────────────────
    // Shows the six areas as bars in plain language, the top-three code, and
    // the "You may enjoy" list. The RIASEC letters appear only as the code
    // itself; the areas are always named in student-facing words.
    function cqRenderRiasec(r) {
      if (!r) return;
      const bars = document.getElementById('air-riasec-bars');
      const codeEl = document.getElementById('air-riasec-code');
      const enjoyEl = document.getElementById('air-enjoy');
      if (!bars) return;

      bars.innerHTML = '';
      (r.ranked || []).forEach(d => {
        const row = document.createElement('div');
        row.className = 'bar-row air-riasec-row';
        row.innerHTML = '<span class="bar-row-label"><span class="dim-swatch" data-dim="' + d.dim + '"></span><span class="air-riasec-name"></span></span>' +
          '<progress class="progress" data-dim="' + d.dim + '" max="100" value="' + Number(d.pct || 0) + '">' + Number(d.pct || 0) + '</progress>' +
          '<span class="bar-row-value">' + Number(d.pct || 0) + '</span>';
        row.querySelector('.air-riasec-name').textContent = d.plain || d.name;
        bars.appendChild(row);
      });

      // The top three letters are the code; each tile carries its area's colour.
      const codeLetters = (r.code || '').split('')
        .map(l => ({ letter: l, dim: (r.ranked || []).find(d => d.dim === l) }))
        .filter(x => x.dim);
      if (codeEl) {
        codeEl.textContent = '';
        codeEl.setAttribute('aria-label', 'Interest code ' + codeLetters.map(x => x.letter).join(' '));
        codeLetters.forEach(x => {
          const tile = document.createElement('span');
          tile.className = 'riasec-tile air-riasec-code-tile';
          tile.dataset.dim = x.letter;
          tile.textContent = x.letter;
          codeEl.appendChild(tile);
        });
      }

      // What the letters stand for: formal area name plus the plain "you like…" line.
      const keyEl = document.getElementById('air-code-key');
      if (keyEl) {
        keyEl.innerHTML = '';
        codeLetters.forEach(x => {
          const name = (typeof RS_DIM_NAMES !== 'undefined' && RS_DIM_NAMES[x.letter]) || x.dim.name;
          const mean = (typeof RS_DIM_MEANING !== 'undefined' && RS_DIM_MEANING[x.letter]) || x.dim.meaning;
          if (!name || !mean) return;
          const row = document.createElement('div');
          row.innerHTML = '<dt><span class="riasec-tile air-code-key-letter" data-dim="' + x.letter + '"></span><span class="air-code-key-name"></span></dt>' +
            '<dd>You like <span class="air-code-key-mean"></span></dd>';
          row.querySelector('.air-code-key-letter').textContent = x.letter;
          row.querySelector('.air-code-key-name').textContent = name;
          row.querySelector('.air-code-key-mean').textContent = mean + '.';
          keyEl.appendChild(row);
        });
      }

      // Flag genuinely close scores rather than implying a firm ranking (doc section 8).
      const note = document.getElementById('air-riasec-note');
      if (note) {
        const tied = (r.close || []).find(g => g.length > 1 && r.ranked && g.indexOf(r.ranked[0].dim) !== -1);
        note.textContent = r.flat
          ? 'Your answers spread evenly across the areas, so no single one stands out yet.'
          : r.consistency === 'low'
            ? 'Your top two areas are an unusual mix. That can be a real strength; it is worth talking through with a counsellor.'
            : tied
              ? 'Your top areas scored very close together, so treat them as similarly strong.'
              : 'Your strongest area stands clearly ahead of the rest.';
      }

      if (enjoyEl) {
        enjoyEl.innerHTML = '';
        (r.enjoy || []).forEach(t => {
          const li = document.createElement('li');
          li.textContent = t.charAt(0).toUpperCase() + t.slice(1);
          enjoyEl.appendChild(li);
        });
      }

      const matched = document.getElementById('air-match-note');
      if (matched && r.consideredCount) {
        matched.textContent = r.qualifiedCount + ' of ' + r.consideredCount + ' careers scored above the minimum match level. Ranked by how well each fits your interests, subjects and stream.';
      }
    }

    // ══════════════════════════════════════════════════════════════
    // SYNC QUIZ RESULTS → DASHBOARD / RESULTS / STREAM / PROGRESS
    // ══════════════════════════════════════════════════════════════

    // ── Home (app.html#/dashboard), drawn by syncDashboard() ────────
    // With results, the top match leads, with the reasons it fits drawn
    // from the student's own answers, then every other match as a smaller
    // card. Before the first quiz, the quiz is the one thing on the page.

    // Filled in by syncUser() once GET /me answers; Home renders without it first.
    let dbFirstName = '';
    // The interest-code stickers stick down once per page load, not on
    // every return to Home.
    let dbCodeStuck = false;

    // "The Applied Investigator" → "an Applied Investigator".
    function dbTypePhrase(type) {
      const t = String(type || '').replace(/^the\s+/i, '').trim();
      return t ? (/^[aeiou]/i.test(t) ? 'an ' : 'a ') + t : '';
    }

    // The greeting, with the name left out until it is known.
    // d is the quiz result, or null before the first quiz.
    function dbHello(d) {
      if (!d) return 'Let\'s find your direction' + (dbFirstName ? ', ' + dbFirstName : '') + '.';
      const type = dbTypePhrase(d.personality_type);
      return type
        ? (dbFirstName ? dbFirstName + ', you\'re ' : 'You\'re ') + type + '.'
        : (dbFirstName ? dbFirstName + ', your' : 'Your') + ' results are in.';
    }

    // Why a career fits, from what this student actually answered. Every
    // part is an overlap between the student and the career; a part with
    // no overlap (or no data, as in a run saved before the world and subject
    // questions) is left out rather than guessed.
    function dbReasons(c) {
      const r = (appResults && appResults.riasec) || {};
      const cat = (typeof RIASEC_CAREERS !== 'undefined' ? RIASEC_CAREERS : []).find(x => x.title === c.title);
      const out = { dims: [], world: '', subjects: [] };
      if (!cat) return out;
      const mine = String(r.code || '').split('').filter(l => 'RIASEC'.includes(l));
      if (cat.riasec && mine.length) {
        // The student's own order (strongest first, as in the code under
        // the greeting), so every card names shared interests the same way.
        out.dims = mine.filter(l => (cat.riasec[l] || 0) >= 50).slice(0, 2);
      }
      const worlds = Array.isArray(r.domains) ? r.domains.map(d => d.key)
        : r.domainScores ? Object.keys(r.domainScores).filter(k => r.domainScores[k] >= 0.5) : [];
      const w = (cat.domains || []).find(k => worlds.includes(k));
      if (w && typeof RS_DOMAINS !== 'undefined' && RS_DOMAINS[w]) out.world = RS_DOMAINS[w].label;
      const s = r.subjectScores;
      if (s && typeof RS_SUBJECTS !== 'undefined') {
        const best = Math.max.apply(null, Object.keys(s).map(k => s[k] || 0));
        if (best > 0) {
          out.subjects = (cat.subjects || []).filter(k => (s[k] || 0) >= best * 0.5 && RS_SUBJECTS[k])
            .slice(0, 2).map(k => RS_SUBJECTS[k].label);
        }
      }
      return out;
    }

    function dbPlain(l) {
      const r = (appResults && appResults.riasec) || {};
      const x = (r.ranked || []).find(z => z.dim === l) || {};
      return x.plain || (typeof RS_DIM_PLAIN !== 'undefined' && RS_DIM_PLAIN[l]) || x.name || l;
    }
    const dbCap = t => t.charAt(0).toUpperCase() + t.slice(1);
    // "Investigating & problem solving" → "investigating": short enough to
    // name every interest a row of stickers shows in one line. The header
    // lists the full names.
    const dbShort = l => dbPlain(l).split(/[\s&,]+/)[0].toLowerCase();
    const dbAnd = list => list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0] || '';
    const dbTiles = dims => '<span class="db-why-tiles" aria-hidden="true">' +
      dims.map(l => '<span class="riasec-tile" data-dim="' + l + '">' + l + '</span>').join('') + '</span>';

    // A row of the side panel: a mark (stickers or an icon), a muted label
    // and the line that matters. label comes first unless lead is set.
    function dbRow(mark, label, text, lead) {
      const l = '<span class="db-why-label">' + label + '</span>', t = '<span class="db-why-value">' + esc(text) + '</span>';
      return '<li class="db-why-row">' + mark + '<span class="db-why-text">' + (lead ? t + l : l + t) + '</span></li>';
    }
    const dbIcon = name => '<span class="icon-tile" aria-hidden="true">' + icon(name) + '</span>';

    // The featured career: big title, what the work is, and why it is this
    // student's, each reason next to the thing in their answers it came from.
    function dbPick(c) {
      const p = Math.round(c.match_pct || 0);
      const why = dbReasons(c);
      const code = String((appResults.riasec || {}).code || '').split('').filter(l => 'RIASEC'.includes(l));
      // With no overlap to show, the interest row falls back to the
      // student's own strongest interests, which are true whatever the career.
      const dims = why.dims.length ? why.dims : code.slice(0, 2);
      const rows = [];
      if (dims.length) rows.push(dbRow(dbTiles(dims), why.dims.length ? 'Uses what you enjoy most' : 'What you enjoy most', dbCap(dbAnd(dims.map(dbShort)))));
      if (why.world) rows.push(dbRow(dbIcon('compass'), 'In the world you picked', why.world));
      if (why.subjects.length) rows.push(dbRow(dbIcon('book-open'), 'Built on subjects you picked', dbAnd(why.subjects)));
      return '<section class="card db-pick' + (rows.length ? ' db-pick-split' : '') + '" aria-labelledby="db-pick-title">' +
        '<div class="db-pick-main">' +
          '<p class="db-pick-kicker">Your top match</p>' +
          '<h2 class="db-pick-title" id="db-pick-title">' + esc(c.title) + '</h2>' +
          (c.why ? '<p class="db-pick-what">' + esc(c.why) + '</p>' : '') +
          '<p class="db-pick-fit"><span class="db-pick-pct">' + p + '%</span> ' + esc(fitLabel(p).split(',')[0].toLowerCase()) + ' for you</p>' +
          '<div class="cluster cluster-lg db-pick-actions">' +
            '<button class="btn btn-primary" type="button" data-career="' + esc(c.title) + '" onclick="rmRemember(this.dataset.career);navTo(\'roadmap\')">' + icon('route') + 'See its roadmap</button>' +
            '<button class="btn btn-ghost" type="button" data-career="' + esc(c.title) + '" onclick="cdOpen(this.dataset.career)">What the work is like</button>' +
          '</div>' +
        '</div>' +
        (rows.length ? '<div class="db-why"><h3 class="db-why-title">Why it\'s you</h3><ul class="db-why-list">' + rows.join('') + '</ul></div>' : '') +
        '</section>';
    }

    // One smaller card per other match: what the work is (which is what
    // tells close careers apart), and the student's interest stickers it
    // uses, named in short words. withUses is false when every card would
    // show the same interests, since the same line on each card says nothing.
    // tied marks a career the quiz scored as close as the top match.
    function dbAlt(c, withUses, tied) {
      const p = Math.round(c.match_pct || 0);
      const dims = withUses ? dbReasons(c).dims : [];
      return '<li><button class="db-alt" type="button" data-career="' + esc(c.title) + '" onclick="cdOpen(this.dataset.career)">' +
        '<span class="db-alt-head"><span class="db-alt-title">' + esc(c.title) + '</span><span class="db-alt-score"><span class="db-alt-pct">' + p + '%</span>' +
        (tied ? '<span class="db-alt-tie">Joint top</span>' : '') + '</span></span>' +
        (c.why ? '<span class="db-alt-line">' + esc(c.why) + '</span>' : '') +
        (dims.length ? '<span class="db-alt-uses">' + dbTiles(dims) +
          '<span><span class="visually-hidden">Uses your </span>' + esc(dbCap(dbAnd(dims.map(dbShort)))) + '</span></span>' : '') +
        '</button></li>';
    }

    // Before the first quiz: what the quiz is, and what the student gets
    // from it, laid out like the results it turns into. The three blank
    // stickers are where their interest code will go.
    function dbStart() {
      const blank = '<span class="db-why-tiles" aria-hidden="true">' + '<span class="riasec-tile db-tile-blank">?</span>'.repeat(3) + '</span>';
      return '<section class="card db-pick db-pick-split" aria-labelledby="db-quiz-title">' +
        '<div class="db-pick-main">' +
          '<p class="db-pick-kicker">Start here</p>' +
          '<h2 class="db-pick-title" id="db-quiz-title">Take the career quiz</h2>' +
          '<p class="db-pick-what">25 questions about what you enjoy, in about 10 minutes. There are no right or wrong answers, just pick what sounds like you.</p>' +
          '<div class="cluster cluster-lg db-pick-actions"><button class="btn btn-primary" type="button" onclick="cqStart()">Start the quiz</button>' +
          '<span class="small muted">You can pause and come back.</span></div>' +
        '</div>' +
        '<div class="db-why"><h3 class="db-why-title">What you\'ll get</h3><ul class="db-why-list">' +
          dbRow(blank, 'The three kinds of work you enjoy most', 'Your interest code', true) +
          dbRow(dbIcon('compass'), 'Ranked by your interests, subjects and stream', 'Careers that fit you', true) +
          dbRow(dbIcon('graduation-cap'), 'Science, Commerce or Humanities, and why', 'Your stream for Class 11', true) +
          dbRow(dbIcon('route'), 'What to study and which exams to take, year by year', 'A roadmap for the career you pick', true) +
        '</ul></div></section>' +
        '<p class="db-start-alt">Not ready yet? <button class="btn btn-ghost btn-sm" type="button" onclick="navTo(\'explorer\')">Browse every career</button></p>';
    }

    function syncDashboard() {
      const main = document.getElementById('db-main');
      const title = document.getElementById('db-title');
      const sub = document.getElementById('db-sub');
      const codeEl = document.getElementById('db-code');
      // One quiet line greets the student; the card below is the big thing.
      title.textContent = dbHello(appResults);
      if (codeEl) { codeEl.hidden = true; codeEl.innerHTML = ''; }

      // ── No results yet: the quiz is the one thing to do ─────────────
      if (!appResults) {
        sub.hidden = true;
        main.innerHTML = dbStart();
        return;
      }

      // ── With results ───────────────────────────────────────────────
      // top is undefined when every career scored under RS_MIN_FIT.
      const d = appResults, list = d.top_careers || [], top = list[0];
      // The student's interest code beside the greeting, strongest first,
      // each letter named in plain words so it is never an unexplained acronym.
      const code = String((d.riasec || {}).code || '').split('').filter(l => 'RIASEC'.includes(l));
      if (codeEl && code.length) {
        codeEl.innerHTML = '<span class="db-code-label">Your interest code</span><ul class="db-code-list">' +
          code.map(l => '<li><span class="riasec-tile" data-dim="' + l + '" aria-hidden="true">' + l + '</span>' + esc(dbPlain(l)) + '</li>').join('') + '</ul>';
        codeEl.classList.toggle('db-code-stick', !dbCodeStuck);
        dbCodeStuck = true;
        codeEl.hidden = false;
      }
      // What the type means, in the quiz's own words; with no strong match,
      // the stream is the one result left to state.
      const desc = top ? d.personality_desc
        : (d.stream_recommendation ? cqStreamLabel(d) + ' is your recommended stream for Class 11.' : '');
      sub.textContent = desc || '';
      sub.hidden = !desc;

      let html = '';
      const current = rsIsCurrentResult(d);
      if (!current) {
        html += '<div class="alert alert-warn">' + cqRetakeNotice() + '</div>';
      }

      if (top) {
        html += dbPick(top);
        // Every other match (the shortlist is at most five), in one row.
        // Careers the quiz can't tell apart from the top one (rsJointTop)
        // carry a "Joint top" tag; the heading says so when all of them are.
        const joint = Math.max(1, rsJointTop(list));
        const alts = list.slice(1);
        const uses = alts.map(c => dbReasons(c).dims.join(''));
        const sameUses = alts.length > 1 && uses.every(u => u === uses[0]);
        if (alts.length) {
          const allTied = joint >= list.length, noneTied = joint < 2;
          html += '<section class="db-alts" aria-labelledby="db-alts-title"><div class="db-alts-head">' +
            '<h2 class="db-alts-title" id="db-alts-title">' +
            (allTied ? 'Just as close for you' : noneTied ? 'Also a good fit for you' : 'Your other matches') + '</h2>' +
            '<button class="btn btn-ghost btn-sm" type="button" onclick="navTo(\'results\')">Compare all ' + list.length + '</button></div>' +
            '<ul class="db-alt-list" style="--cols:' + Math.max(2, Math.min(alts.length, 4)) + '">' +
            alts.map((c, i) => dbAlt(c, !sameUses, !allTied && i + 1 < joint)).join('') + '</ul></section>';
        }
      } else {
        html += '<section class="card-flat">' + '<div class="empty">' + illo('magnifier', 'lg') + '<h2 class="empty-title">No strong match yet</h2>' +
          '<p class="empty-text">No career scored above ' + RS_MIN_FIT + '% from your answers. Browse every career and see how each one fits you.</p>' +
          '<div class="cluster"><button class="btn btn-primary" onclick="navTo(\'explorer\')">Explore careers</button>' +
          '<button class="btn btn-secondary" type="button" onclick="cqStart()">' + icon('refresh-cw') + 'Retake career quiz</button></div></div></section>';
      }
      if (d.stream_recommendation && top) {
        html += '<section class="db-stream" aria-label="Recommended stream">' + dbIcon('graduation-cap') +
          '<p class="db-stream-text">Your stream for Class 11: <b>' + esc(cqStreamLabel(d)) + '</b></p>' +
          '<button class="btn btn-ghost btn-sm" type="button" onclick="exploreStream(appResults && appResults.stream_recommendation)">See careers in this stream</button></section>';
      }
      // Retaking comes after the recommendations, once the student has seen
      // them. An older result already offers it in the notice at the top.
      if (top && current) {
        html += '<p class="db-retake">Think you\'d answer differently now?' +
          '<button class="btn btn-ghost btn-sm" type="button" onclick="cqStart()">' + icon('refresh-cw') + 'Retake career quiz</button></p>';
      }
      main.innerHTML = html;
    }

    let rsFilter = '';
    function syncResults(keepFilter) {
      const list = document.getElementById('career-list');
      const bar = document.getElementById('results-filter');
      const streamVal = document.getElementById('results-stream-val');
      const streamBadge = document.getElementById('results-stream-badge');
      const banner = document.getElementById('results-stream-banner');
      if (!keepFilter) rsFilter = '';

      const empty = (art, title, text, btn) => '<section class="card-flat"><div class="empty">' + illo(art, 'lg') +
        '<h2 class="empty-title">' + title + '</h2><p class="empty-text">' + text + '</p><div class="cluster">' + btn + '</div></div></section>';

      if (!appResults) {
        const staleNote = document.getElementById('res-tie-note');
        if (staleNote) staleNote.hidden = true;
        if (banner) banner.hidden = true;
        if (bar) bar.innerHTML = '';
        if (streamVal) streamVal.textContent = '';
        if (list) list.innerHTML = empty('rocket', 'Take the quiz to see your matches',
          'Answer 25 questions about what you enjoy and we\'ll rank every career for you. It takes about 10 minutes.',
          '<button class="btn btn-primary" onclick="cqStart()">Start the career quiz</button>');
        return;
      }

      const d = appResults;
      if (banner) banner.hidden = !d.stream_recommendation;
      if (streamVal) streamVal.textContent = cqStreamLabel(d);
      if (streamBadge) streamBadge.textContent = 'See careers in this stream';

      if (!list) return;
      const careers = d.top_careers || [];
      if (!careers.length) {
        const staleNote = document.getElementById('res-tie-note');
        if (staleNote) staleNote.hidden = true;
        if (bar) bar.innerHTML = '';
        list.innerHTML = empty('magnifier', 'No strong matches yet',
          'None of the careers scored above ' + RS_MIN_FIT + '% for you. That usually means your answers were spread across many areas, which is fine. Retake the quiz, or explore careers yourself.',
          '<button class="btn btn-primary" onclick="cqStart()">Retake the quiz</button><button class="btn btn-secondary" onclick="navTo(\'explorer\')">Explore careers</button>');
        return;
      }

      // Filter chips: All plus every field present in these matches.
      if (bar) {
        const counts = {};
        careers.forEach(c => { const f = c.field || 'Other'; counts[f] = (counts[f] || 0) + 1; });
        const chip = (label, cat, n) => '<button class="chip filter-chip' + (rsFilter === cat ? ' active' : '') + '" type="button" role="radio" aria-checked="' + (rsFilter === cat) +
          '" data-cat="' + esc(cat) + '" onclick="filterChip(this)">' + esc(label) + ' <span class="chip-count">' + n + '</span></button>';
        bar.innerHTML = chip('All', '', careers.length) + Object.keys(counts).map(f => chip(f, f, counts[f])).join('');
      }

      // Joint top matches (rsJointTop): one note above the list for the whole
      // group, and a tag on each tied card. Judged on the unfiltered list, so
      // a filter chip never changes which careers count as tied.
      const joint = rsJointTop(careers);
      let tieNote = document.getElementById('res-tie-note');
      if (!tieNote) {
        tieNote = document.createElement('p');
        tieNote.id = 'res-tie-note';
        tieNote.className = 'small muted';
        list.insertAdjacentElement('beforebegin', tieNote);
      }
      tieNote.hidden = joint < 2;
      tieNote.textContent = joint >= 2 ? 'Your top ' + joint + ' are equally strong matches: the quiz can\'t separate them, so explore each.' : '';

      list.innerHTML = '';
      careers.filter(c => !rsFilter || (c.field || 'Other') === rsFilter).forEach(c => {
        const tied = joint >= 2 && careers.indexOf(c) < joint;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'card card-link career-card stack-sm stack';
        card.onclick = () => cdOpen(c.title);
        card.innerHTML = '<span class="card-head"><span class="card-title career-name"></span><span class="cluster">' +
          (tied ? '<span class="badge badge-accent">Joint top match</span>' : '') + '<span class="badge fit-badge ' + fitClass(c.match_pct) + '"></span></span></span>' +
          '<span class="small muted career-field"></span><span class="card-sub career-reason"></span>' +
          (c.salary ? '<span class="small"><span class="muted">Starting salary</span> <b class="career-salary"></b></span>' : '');
        card.querySelector('.career-name').textContent = c.title;
        card.querySelector('.fit-badge').textContent = fitLabel(c.match_pct);
        card.querySelector('.career-field').textContent = [c.field, c.stream].filter(Boolean).join(', ');
        card.querySelector('.career-reason').textContent = c.why || '';
        if (c.salary) card.querySelector('.career-salary').textContent = String(c.salary).replace(/\s*starting$/i, '');
        list.appendChild(card);
      });
    }

    // ── Career detail (app.html#/careerdetail/<career>?from=explorer) ──
    // Opened from Career Matches, the dashboard strip and the explorer. The
    // career and where it was opened from are in the address, so a reload or
    // a shared link re-opens the same one; with none named it falls back to
    // the top match.
    const CD_BACK = { results: 'Matches', dashboard: 'Dashboard', explorer: 'Explore Careers' };
    let cdFrom = null, cdReq = 0;

    function cdOpen(title) {
      appOpen('careerdetail', title, { from: CD_BACK[appView] ? appView : null });
    }

    // Opened from inside the app: step back, which also restores the
    // explorer's filters. Opened from a link: go to where it says it came from.
    function cdBack() {
      if (history.state && history.state.app) history.back();
      else appGo(appDefaultHash(cdFrom || 'results'));
    }

    // Catalogue row first (it has the RIASEC profile, subjects and domains);
    // a quiz-run career that has since left the catalogue still shows from
    // what the run saved.
    function cdCareerData(title) {
      const db = typeof RIASEC_CAREERS !== 'undefined' ? RIASEC_CAREERS : [];
      const tops = (appResults && appResults.top_careers) || [];
      const cat = db.find(c => c.title === title) || null;
      const top = tops.find(c => c.title === title) || null;
      if (!cat && !top) return null;
      return { title: title, cat: cat, top: top, base: cat || top, rank: top ? tops.indexOf(top) : -1 };
    }

    function cdRender(picked) {
      const body = document.getElementById('cd-body');
      const back = document.getElementById('cd-back');
      back.innerHTML = icon('arrow-left') + 'Back to ' + (CD_BACK[cdFrom] || 'Matches');
      const tops = (appResults && appResults.top_careers) || [];
      const d = cdCareerData(picked) || (tops[0] && cdCareerData(tops[0].title));
      if (!d) {
        body.innerHTML = '<section class="card-flat"><div class="empty">' + illo('map-pin', 'lg') +
          '<h1 class="empty-title">Pick a career to see its details</h1>' +
          '<p class="empty-text">Take the career quiz to get your matches, or browse every career in the explorer.</p>' +
          '<div class="cluster"><button class="btn btn-primary" onclick="navTo(\'explorer\')">Explore careers</button></div></div></section>';
        return;
      }

      const c = d.base, profile = exStudentProfile();
      const fit = profile && d.cat ? rsCareerFit(profile, d.cat) : null;
      // The quiz's own figure when this is one of the student's matches, so
      // the page agrees with Career Matches.
      const pct = d.top ? d.top.match_pct : fit ? Math.round(fit.fit * 100) : null;

      let html = '<section class="card stack" aria-labelledby="cd-title">' +
        '<div class="card-head"><div class="stack-xs stack"><p class="small muted">' + esc([c.field, c.stream].filter(Boolean).join(', ')) + '</p>' +
        '<h1 class="card-title-lg" id="cd-title">' + esc(c.title) + '</h1></div>' +
        (pct === null ? '<span class="badge fit-low">Fit unknown</span>' : '<span class="badge ' + fitClass(pct) + '">' + esc(fitLabel(pct)) + '</span>') + '</div>' +
        (c.why ? '<p>' + esc(c.why) + '</p>' : '') +
        '<div class="cluster">' +
        (d.rank >= 0 ? '<button class="btn btn-primary" data-career="' + esc(c.title) + '" onclick="spCareer=this.dataset.career;navTo(\'space\')">' + icon('newspaper') + 'News and jobs</button>' : '') +
        (pct === null ? '<button class="btn btn-primary" onclick="cqStart()">Take the quiz to see your fit</button>' : '') +
        '<button class="btn btn-ghost" onclick="navTo(\'chat\')">' + icon('message-square') + 'Ask AI Chat about it</button></div></section>';

      html += '<div class="grid-2">';
      // Why it fits: the three layers the match % is blended from.
      if (fit) {
        const layer = (label, part) => '<div class="bar-row"><span class="bar-row-label">' + label + '</span>' +
          (part === null ? '<span class="muted small">Not enough answers</span><span></span>'
            : '<progress class="progress progress-ink" max="100" value="' + Math.round(part * 100) + '">' + Math.round(part * 100) + '</progress><span class="bar-row-value">' + Math.round(part * 100) + '</span>') + '</div>';
        html += '<section class="card-flat stack" aria-labelledby="cd-fit-title"><h2 class="card-title" id="cd-fit-title">How it fits you</h2>' +
          layer('Interests', fit.parts.interest) + layer('World', fit.parts.domain) + layer('Subjects', fit.parts.subjects) +
          '<p class="small muted">Interests compare what you enjoy with the work, world is the area you want to work in, and subjects compare your strong subjects with what it needs.</p></section>';
      }
      // The kind of work: the career's three strongest interest areas.
      if (d.cat && d.cat.riasec) {
        const mine = String((appResults && appResults.riasec && appResults.riasec.code) || '').split('');
        const dims = RS_DIMS.slice().sort((a, b) => (d.cat.riasec[b] || 0) - (d.cat.riasec[a] || 0)).slice(0, 3);
        html += '<section class="card-flat stack" aria-labelledby="cd-areas-title"><h2 class="card-title" id="cd-areas-title">What the work involves</h2>' +
          '<div class="riasec" aria-label="Work areas ' + dims.join(' ') + '">' + dims.map(k => '<span class="riasec-tile" data-dim="' + k + '">' + k + '</span>').join('') + '</div>' +
          '<div class="list">' + dims.map(k => '<div class="list-row"><span class="grow"><span class="list-title">' + esc(RS_DIM_PLAIN[k]) + '</span>' +
            (mine.includes(k) ? ' <span class="badge fit-strong">One of your strengths</span>' : '') +
            '<br><span class="list-meta">' + esc(RS_DIM_MEANING[k]) + '</span></span></div>').join('') + '</div>' +
          // Required credit: many careers' RIASEC profiles come from O*NET (CC BY 4.0).
          '<p class="small muted">Career interest profiles are based in part on O*NET 29.3 (U.S. Department of Labor/ETA), used under CC BY 4.0.</p></section>';
      }
      html += '</div>';

      const subjects = ((d.cat && d.cat.subjects) || []).map(k => RS_SUBJECTS[k]).filter(Boolean);
      const worlds = ((d.cat && d.cat.domains) || []).map(k => RS_DOMAINS[k]).filter(Boolean);
      html += '<div class="grid-2"><section class="card-flat stack" aria-labelledby="cd-glance-title"><h2 class="card-title" id="cd-glance-title">At a glance</h2><dl class="kv">' +
        '<dt class="exa-key">Starting salary</dt><dd class="exa-val">' + esc(String(c.salary || 'Not listed').replace(/\s*starting$/i, '')) + '</dd>' +
        '<dt class="exa-key">Class 11 stream</dt><dd class="exa-val">' + esc(c.stream || 'Any stream') + '</dd>' +
        (worlds.length ? '<dt class="exa-key">World</dt><dd class="exa-val">' + esc(worlds.map(w => stripEmoji(w.label)).join(', ')) + '</dd>' : '') +
        '</dl></section>';
      if (subjects.length) {
        html += '<section class="card-flat stack" aria-labelledby="cd-subj-title"><h2 class="card-title" id="cd-subj-title">Subjects to focus on</h2><div class="cluster">' +
          subjects.map(sj => '<span class="badge badge-outline">' + esc(stripEmoji(sj.label)) + '</span>').join('') + '</div></section>';
      }
      html += '</div>';

      html += '<section class="card-flat stack" aria-labelledby="cd-rm-title"><h2 class="card-title" id="cd-rm-title">Your path from Class 10</h2>' +
        '<div class="alert alert-info" id="cd-rm-note" role="status">Loading roadmap…</div><div id="cd-timeline"></div></section>';
      body.innerHTML = html;

      const req = ++cdReq;
      CareerAPI.me.roadmap(c.title).then(r => {
        if (req !== cdReq) return;
        document.getElementById('cd-rm-note').hidden = true;
        rmRoad(document.getElementById('cd-timeline'), r.roadmap.steps);
      }, err => {
        if (req !== cdReq) return;
        document.getElementById('cd-rm-note').textContent = err.code === 'not_found'
          ? 'We\'re still writing the roadmap for ' + c.title + '. Check back soon, or ask AI Chat for the steps.'
          : err.message;
      });
    }

    // ══════════════════════════════════════════════════════════════
    // CAREER EXPLORER
    //
    // Every card is built from RIASEC_CAREERS, so the explorer lists the
    // whole database and can never drift out of sync with the quiz: add a
    // career to the catalogue and it shows up here with no markup change.
    //
    // Fit % comes from the same rsCareerFit() the shortlist is ranked with,
    // so a career reads the same percentage here as on the results page —
    // including the ones the diversity and minimum-fit rules keep out of the
    // top five. Before the quiz is taken there is no profile to compare
    // against, so the cards drop the fit row instead of inventing a number.
    // ══════════════════════════════════════════════════════════════

    // Four controls narrow the grid — category chips, stream, minimum fit and
    // the search box — and they compose. Each control's counts are computed
    // with the OTHER filters already applied, so a chip reads "how many would
    // I see if I clicked this" rather than a number that never moves.
    //
    // Chips group the catalogue's `family` tags into the handful of buckets a
    // student actually browses by. Families are grouped rather than listed
    // one-per-chip because fourteen chips scan as a wall, not a filter.
    const EX_GROUPS = [
      { key: 'all', label: 'All', families: null },
      { key: 'tech', label: 'Technology', families: ['computing'] },
      { key: 'engineering', label: 'Engineering', families: ['engineering', 'architecture', 'transport'] },
      { key: 'healthcare', label: 'Medicine & Life Sciences', families: ['medicine', 'ayush', 'allied-health', 'psychology', 'life-science'] },
      { key: 'commerce', label: 'Commerce & Management', families: ['accounting', 'finance', 'business', 'operations'] },
      { key: 'creative', label: 'Design & Media', families: ['design', 'media-arts'] },
      { key: 'people', label: 'Law & Social Sciences', families: ['law', 'social-science'] },
      { key: 'public', label: 'Government & Public Service', families: ['public-service', 'education'] }
    ];

    // Class 11 streams, in the order a student is likely to look for them.
    // Any token the catalogue uses that is not listed here still gets an
    // option, appended at the end.
    const EX_STREAM_ORDER = ['PCM+CS', 'PCM', 'PCB', 'Commerce', 'Arts', 'ITI', 'Any'];

    // Minimum-fit steps. The labels are worded in plain terms because "65%"
    // on its own does not tell a student whether that is good.
    const EX_FIT_STEPS = [
      { key: 'all', label: 'Any fit', min: 0 },
      { key: '85', label: 'Excellent · 85%+', min: 85 },
      { key: '75', label: 'Strong · 75%+', min: 75 },
      { key: '65', label: 'Good · 65%+', min: 65 }
    ];

    // needsFit marks the orders that only mean something once the quiz has
    // produced a profile — they are left out of the menu until then.
    const EX_SORTS = [
      { key: 'fit', label: 'Best fit', needsFit: true },
      { key: 'az', label: 'Name: A → Z' },
      { key: 'za', label: 'Name: Z → A' },
      { key: 'salary-high', label: 'Salary: high → low' },
      { key: 'salary-low', label: 'Salary: low → high' },
      { key: 'category', label: 'Category' }
    ];

    let exGroup = 'all', exStream = 'all', exFit = 'all', exSort = '', exQuery = '';
    let exCareers = null, exGroups = null;

    // The student's profile in the shape rsCareerFit() takes, or null before
    // the quiz. The results payload's riasec.pct comes first: it holds the
    // exact scores the shortlist was ranked with. riasecScores is only a
    // fallback, because a run loaded from the server stores it rounded to
    // whole numbers, which moved some careers a point off their shortlist %.
    // A result from before the world or subject questions has no scores for
    // them; those layers are null and rsCareerFit() leaves them out.
    function exStudentProfile() {
      const s = loadState();
      const r = appResults && appResults.riasec;
      const pct = (r && r.pct) || (s.riasecScores && s.riasecScores.pct);
      if (!pct) return null;
      return {
        pct: pct,
        domains: (r && r.domainScores) || null,
        subjects: (r && r.subjectScores) || null
      };
    }

    // Colour tracks how strong the match is, not the card's position: with a
    // seventy-plus cards on screen, rank-based colour would say nothing.
    function exBand(pct) {
      return pct >= 85 ? 0 : pct >= 75 ? 1 : pct >= 65 ? 2 : pct >= 55 ? 3 : 4;
    }

    // Salaries are authored as copy ("₹5–9 LPA starting"), not numbers, so
    // sorting reads the range back out of the string. A career with no figure
    // at all ("Varies widely") gets null and always sorts to the end rather
    // than being treated as ₹0.
    function exSalaryRange(text) {
      const span = String(text || '').match(/(\d+)\s*[–—-]\s*(\d+)/);
      if (span) return { low: +span[1], high: +span[2] };
      const single = String(text || '').match(/(\d+)/);
      return single ? { low: +single[1], high: +single[1] } : null;
    }

    // "PCB / PCM" means either stream works, so a career carries a list of
    // streams, not one.
    function exStreamsOf(career) {
      return String(career.stream || '').split('/').map(s => s.trim()).filter(Boolean);
    }

    function exBuildList() {
      const db = typeof RIASEC_CAREERS !== 'undefined' ? RIASEC_CAREERS : [];
      const profile = exStudentProfile();
      // Where each career sits in the student's quiz shortlist (1-5).
      const tops = (profile && appResults && appResults.top_careers) || [];
      const rankOf = {};
      tops.forEach((t, i) => { rankOf[t.title] = i + 1; });
      // Ranks up to this are joint top matches (rsJointTop), tagged as such.
      const jointTo = rsJointTop(tops) >= 2 ? rsJointTop(tops) : 0;
      return db.map(c => ({
        career: c,
        match_pct: profile ? Math.round(rsCareerFit(profile, c).fit * 100) : null,
        match_rank: rankOf[c.title] || null,
        joint: !!rankOf[c.title] && rankOf[c.title] <= jointTo,
        salary: exSalaryRange(c.salary),
        streams: exStreamsOf(c),
        // Searching the stream and the "why" line too means "PCB" or
        // "helping people" find careers whose titles never say either.
        haystack: (c.title + ' ' + c.field + ' ' + c.stream + ' ' + c.why).toLowerCase()
      }));
    }

    // Any family missing from EX_GROUPS is collected into "Other", so a new
    // family in the catalogue can never leave careers reachable only from the
    // All chip. Counts are filled in per render by exRenderDrawer().
    function exGroupsFor(list) {
      const groups = EX_GROUPS.map(g => Object.assign({}, g));
      const mapped = {};
      groups.forEach(g => (g.families || []).forEach(f => { mapped[f] = 1; }));
      const extra = [];
      list.forEach(it => {
        const fam = it.career.family || '';
        if (fam && !mapped[fam] && extra.indexOf(fam) === -1) extra.push(fam);
      });
      if (extra.length) groups.push({ key: 'other', label: 'Other', families: extra });
      // Drop buckets the catalogue has nothing in — but keep All, which is
      // the fallback selection.
      return groups.filter(g => !g.families ||
        list.some(it => g.families.indexOf(it.career.family) !== -1));
    }

    function exGroupBy(key) {
      return (exGroups || []).find(g => g.key === key) || null;
    }

    function exInGroup(item, group) {
      return !group || !group.families || group.families.indexOf(item.career.family) !== -1;
    }

    function exStreamMatch(item, token) {
      if (item.streams.indexOf(token) !== -1) return true;
      // A career marked "Any" is open from every stream, so it stays visible
      // whichever stream is picked.
      return token !== 'Any' && item.streams.indexOf('Any') !== -1;
    }

    function exHasFit() {
      return !!(exCareers && exCareers.length && exCareers[0].match_pct !== null);
    }

    // `skip` names one control to ignore, which is how each control's own
    // count is worked out: the stream counts apply the chips, the search and
    // the fit floor, but not the stream.
    function exPasses(item, skip) {
      if (skip !== 'group' && !exInGroup(item, exGroupBy(exGroup))) return false;
      if (skip !== 'stream' && exStream !== 'all' && !exStreamMatch(item, exStream)) return false;
      if (skip !== 'fit' && exFit !== 'all') {
        if (item.match_pct === null || item.match_pct < +exFit) return false;
      }
      if (skip !== 'query') {
        const q = exQuery.trim().toLowerCase();
        if (q && item.haystack.indexOf(q) === -1) return false;
      }
      return true;
    }

    // Stream tokens the catalogue actually uses, in EX_STREAM_ORDER first.
    function exStreamOptions(list) {
      const seen = {};
      list.forEach(it => it.streams.forEach(s => { seen[s] = 1; }));
      const known = EX_STREAM_ORDER.filter(s => seen[s]);
      const rest = Object.keys(seen).filter(s => EX_STREAM_ORDER.indexOf(s) === -1).sort();
      return known.concat(rest);
    }

    function exSortsFor(hasFit) {
      return EX_SORTS.filter(s => !s.needsFit || hasFit);
    }

    // The menu selection, or — while it is still on its default — best fit
    // when there is a profile to rank by and A → Z before that.
    function exActiveSort() {
      const hasFit = exHasFit();
      if (exSort && exSortsFor(hasFit).some(s => s.key === exSort)) return exSort;
      return hasFit ? 'fit' : 'az';
    }

    function exComparator(sort) {
      const byTitle = (a, b) => a.career.title.localeCompare(b.career.title);
      // Unknown salaries sort last in both directions — they are missing
      // data, not cheap jobs.
      const bySalary = dir => (a, b) => {
        if (!a.salary || !b.salary) return (a.salary ? -1 : b.salary ? 1 : 0) || byTitle(a, b);
        // Equal ends are broken on the other end of the range — ₹3–8 LPA
        // really does start lower than ₹3–15 LPA — and only then by name.
        const [va, ta] = dir === 'desc' ? [a.salary.high, a.salary.low] : [a.salary.low, a.salary.high];
        const [vb, tb] = dir === 'desc' ? [b.salary.high, b.salary.low] : [b.salary.low, b.salary.high];
        return (dir === 'desc' ? (vb - va) || (tb - ta) : (va - vb) || (ta - tb)) || byTitle(a, b);
      };
      switch (sort) {
        // The quiz shortlist leads, in its own order. It keeps at most two
        // careers per family for variety, so a career outside it can have a
        // higher % than one inside it; the "Your match" tag says why.
        case 'fit': return (a, b) => {
          const ra = a.match_rank || Infinity, rb = b.match_rank || Infinity;
          if (ra !== rb) return ra - rb;
          return (b.match_pct - a.match_pct) || byTitle(a, b);
        };
        case 'za': return (a, b) => byTitle(b, a);
        case 'salary-high': return bySalary('desc');
        case 'salary-low': return bySalary('asc');
        case 'category': return (a, b) => {
          const ga = exGroupOf(a), gb = exGroupOf(b);
          return (ga || '').localeCompare(gb || '') || byTitle(a, b);
        };
        default: return byTitle;
      }
    }

    // Label of the bucket a career falls in — used by the Category sort so
    // the grid groups the way the chips do.
    function exGroupOf(item) {
      const g = (exGroups || []).find(x => x.families && exInGroup(item, x));
      return g ? g.label : 'Other';
    }

    function exCard(item) {
      const c = item.career, pct = item.match_pct;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'card-flat card-link explore-card stack-sm stack';
      card.title = c.why || '';   // the one-line reason, without stretching every card
      card.onclick = () => cdOpen(c.title);
      card.innerHTML = '<span class="card-head"><span class="card-title"></span>' +
        (pct === null ? '' : '<span class="badge ' + fitClass(pct) + '"></span>') + '</span>' +
        '<span class="small muted field"></span><span class="small ex-salary"></span>' +
        (item.match_rank ? '<span class="badge badge-accent ex-yours"></span>' : '');
      card.querySelector('.card-title').textContent = c.title;
      if (item.match_rank) card.querySelector('.ex-yours').textContent = item.joint ? 'Joint top match' : 'Your #' + item.match_rank + ' match';
      if (pct !== null) card.querySelector('.badge').textContent = fitLabel(pct);
      card.querySelector('.field').textContent = [c.field, c.stream].filter(Boolean).join(', ');
      card.querySelector('.ex-salary').textContent = c.salary ? String(c.salary).replace(/\s*starting$/i, '') + ' to start' : 'Salary not listed';
      return card;
    }

    function exChip(key, label, count, on, onClick) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'chip filter-chip' + (on ? ' active' : '') + (count === 0 && !on ? ' is-empty' : '');
      el.disabled = count === 0 && !on;
      el.dataset.k = key;
      el.setAttribute('aria-pressed', String(!!on));
      el.innerHTML = '<span class="fc-label"></span><span class="fc-n chip-count"></span>';
      el.querySelector('.fc-label').textContent = label;
      el.querySelector('.fc-n').textContent = count;
      el.onclick = onClick;
      return el;
    }

    function exSection(title, chips) {
      const wrap = document.createElement('div');
      wrap.className = 'stack-sm stack';
      wrap.innerHTML = '<p class="ex-group-title field-label"></p><div class="ex-group-chips chip-group"></div>';
      wrap.querySelector('.ex-group-title').textContent = title;
      const row = wrap.querySelector('.ex-group-chips');
      chips.forEach(c => row.appendChild(c));
      return wrap;
    }

    function exActiveCount() {
      return (exGroup !== 'all' ? 1 : 0) + (exStream !== 'all' ? 1 : 0) + (exFit !== 'all' ? 1 : 0);
    }

    function exIsFiltered() {
      return exActiveCount() > 0 || !!exQuery.trim();
    }

    function exFillSelect(sel, options, value) {
      sel.innerHTML = '';
      options.forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.value;
        opt.textContent = o.label;
        sel.appendChild(opt);
      });
      sel.value = value;
    }

    function exRenderBar(shownCount) {
      const hasFit = exHasFit();

      const sortSel = document.getElementById('ex-sort');
      if (sortSel) {
        exFillSelect(sortSel, exSortsFor(hasFit).map(s => ({ value: s.key, label: s.label })),
          exActiveSort());
      }

      const searchClear = document.getElementById('ex-search-clear');
      if (searchClear) searchClear.hidden = !exQuery;

      const n = exActiveCount();
      const btn = document.getElementById('ex-filter-btn');
      if (btn) btn.classList.toggle('is-on', n > 0);
      const badge = document.getElementById('ex-filter-count');
      if (badge) { badge.textContent = n; badge.hidden = n === 0; }

      const apply = document.getElementById('ex-drawer-apply');
      if (apply) {
        apply.textContent = shownCount === 1 ? 'Show 1 career' : 'Show ' + shownCount + ' careers';
        apply.disabled = shownCount === 0;
      }
      const dsub = document.getElementById('ex-drawer-sub');
      if (dsub) {
        dsub.textContent = n === 0 ? 'Nothing applied yet'
          : n + (n === 1 ? ' filter applied' : ' filters applied');
      }
      const dclear = document.getElementById('ex-drawer-clear');
      if (dclear) dclear.disabled = !exIsFiltered();
    }

    // One removable pill per active filter, so what is being applied is
    // readable with the drawer shut.
    function exRenderActive() {
      const wrap = document.getElementById('ex-active');
      if (!wrap) return;
      wrap.innerHTML = '';

      const pills = [];
      if (exGroup !== 'all') {
        const g = exGroupBy(exGroup);
        pills.push(['Category', g ? g.label : exGroup, () => exSetGroup('all')]);
      }
      if (exStream !== 'all') pills.push(['Stream', exStream, () => exSetStream('all')]);
      if (exFit !== 'all') {
        const step = EX_FIT_STEPS.find(s => s.key === exFit);
        pills.push(['Fit', step ? step.label : exFit + '%+', () => exSetFit('all')]);
      }
      if (exQuery.trim()) pills.push(['Search', '“' + exQuery.trim() + '”', exClearSearch]);

      pills.forEach(([key, value, remove]) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'chip selected ex-active-pill';
        el.innerHTML = '<span class="exa-key"></span>: <span class="exa-val"></span>' + icon('x') + '<span class="visually-hidden"> (remove)</span>';
        el.querySelector('.exa-key').textContent = key;
        el.querySelector('.exa-val').textContent = value;
        el.onclick = remove;
        wrap.appendChild(el);
      });

      if (pills.length > 1) {
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'btn btn-ghost btn-sm ex-active-clear';
        clear.textContent = 'Clear all';
        clear.onclick = exClear;
        wrap.appendChild(clear);
      }
    }

    // Category / stream / fit, all as chips: in a drawer there is room to
    // show every option with its count instead of hiding them in a menu.
    function exRenderDrawer() {
      const body = document.getElementById('ex-drawer-body');
      if (!body) return;
      // Tapping a chip re-renders the whole drawer, which would otherwise
      // drop the keyboard user back to the top of the dialog.
      const active = document.activeElement;
      const refocus = active && active.dataset && body.contains(active) ? active.dataset.k : null;
      body.innerHTML = '';

      body.appendChild(exSection('Category', exGroups.map(g =>
        exChip('cat:' + g.key, g.label,
          exCareers.filter(it => exPasses(it, 'group') && exInGroup(it, g)).length,
          g.key === exGroup,
          () => exSetGroup(g.key)))));

      const streams = [{ key: 'all', label: 'Any stream' }].concat(
        exStreamOptions(exCareers).map(s => ({ key: s, label: s })));
      body.appendChild(exSection('Class 11 stream', streams.map(s =>
        exChip('stream:' + s.key, s.label,
          s.key === 'all'
            ? exCareers.filter(it => exPasses(it, 'stream')).length
            : exCareers.filter(it => exPasses(it, 'stream') && exStreamMatch(it, s.key)).length,
          s.key === exStream,
          () => exSetStream(s.key)))));

      // Nothing to filter by fit until the quiz has run, so the section is
      // left out rather than shown doing nothing.
      if (exHasFit()) {
        body.appendChild(exSection('Minimum fit', EX_FIT_STEPS.map(step =>
          exChip('fit:' + step.key, step.label,
            exCareers.filter(it => exPasses(it, 'fit') && it.match_pct >= step.min).length,
            step.key === exFit,
            () => exSetFit(step.key)))));
      }

      if (refocus) {
        const again = [...body.querySelectorAll('[data-k]')].find(el => el.dataset.k === refocus);
        if (again) again.focus();
      }
    }

    function exRenderGrid() {
      const grid = document.getElementById('explore-grid');
      if (!grid || !exCareers) return;

      const sort = exActiveSort();
      const shown = exCareers.filter(it => exPasses(it)).sort(exComparator(sort));

      grid.innerHTML = '';
      shown.forEach(it => grid.appendChild(exCard(it)));

      if (!shown.length) {
        const none = document.createElement('section');
        none.className = 'card-flat ex-none';
        none.innerHTML = '<div class="empty">' + illo('magnifier', 'lg') + '<h2 class="empty-title"></h2>' +
          '<p class="empty-text">Nothing matches every filter at once. Try a shorter word, a subject you like, or loosen a filter.</p>' +
          '<div class="cluster"><button class="btn btn-secondary" onclick="exClear()">Clear search and filters</button></div></div>';
        none.querySelector('.empty-title').textContent = exQuery.trim()
          ? 'No careers match “' + exQuery.trim() + '”'
          : 'No careers match these filters';
        grid.appendChild(none);
      }

      // The Sort control already names the order, so the subtitle does not
      // repeat it — it answers "how much of the catalogue am I looking at".
      const sub = document.getElementById('ex-sub');
      if (sub) {
        sub.textContent = (shown.length === exCareers.length
          ? 'All ' + exCareers.length + ' careers'
          : 'Showing ' + shown.length + ' of ' + exCareers.length + ' careers') +
          (exHasFit() ? '' : '. Take the quiz to see how each one fits you.');
      }

      return shown.length;
    }

    // The grid is the source of truth for "how many match", so it renders
    // first and everything else is told the number.
    function exRender() {
      if (appView === 'explorer') appSetHash(appHash('explorer', null, exParams()));
      const shown = exRenderGrid();
      exRenderBar(shown);
      exRenderActive();
      exRenderDrawer();
    }

    // params are the filters from the address (#/explorer?stream=PCB&q=…).
    function syncExplorer(params) {
      const grid = document.getElementById('explore-grid');
      if (!grid) return;

      exCareers = exBuildList();
      exGroups = exGroupsFor(exCareers);
      if (params) {
        exQuery = params.q || '';
        exGroup = params.group || 'all';
        exStream = params.stream || 'all';
        exFit = EX_FIT_STEPS.some(s => s.key === params.fit) ? params.fit : 'all';
        exSort = params.sort || '';
        const box = document.getElementById('ex-search');
        if (box) box.value = exQuery;
      }
      if (!exGroups.some(g => g.key === exGroup)) exGroup = 'all';
      if (exStream !== 'all' && exStreamOptions(exCareers).indexOf(exStream) === -1) exStream = 'all';

      exRender();
    }

    // The explorer's filters as address parameters; defaults are left out.
    function exParams() {
      return {
        q: exQuery.trim() ? exQuery : null,
        group: exGroup !== 'all' ? exGroup : null,
        stream: exStream !== 'all' ? exStream : null,
        fit: exFit !== 'all' ? exFit : null,
        sort: exSort || null
      };
    }

    // Opens the explorer narrowed to a recommended stream. "PCM+CS / Commerce"
    // names two, so the first (stronger) one is filtered on; "Any" filters
    // nothing. The filter rides in the address, so it survives the hop in
    // from career_results.html.
    function exploreStream(stream) {
      const first = String(stream || '').split('/')[0].trim();
      appOpen('explorer', null, { stream: first && first !== 'Any' ? first : null });
    }

    // ── Control handlers (wired in app.html) ──
    function exSearch(value) {
      exQuery = value || '';
      exRender();
    }

    function exSetGroup(value) {
      exGroup = value || 'all';
      exRender();
    }

    function exSetStream(value) {
      exStream = value || 'all';
      exRender();
    }

    function exSetFit(value) {
      exFit = value || 'all';
      exRender();
    }

    function exSetSort(value) {
      exSort = value || '';
      exRender();
    }

    function exClearSearch() {
      exQuery = '';
      const box = document.getElementById('ex-search');
      if (box) { box.value = ''; box.focus(); }
      exRender();
    }

    // ── The filter drawer ──
    // Filtering stays live while the drawer is open — the grid behind it
    // updates as chips are tapped — so the footer button only has to close
    // it, and it says how many careers are waiting.
    function exOpenFilters() {
      document.body.classList.add('ex-filters-open');
      const drawer = document.getElementById('ex-drawer');
      const btn = document.getElementById('ex-filter-btn');
      if (drawer) drawer.setAttribute('aria-hidden', 'false');
      if (btn) btn.setAttribute('aria-expanded', 'true');
      const close = document.getElementById('ex-drawer-close');
      if (close) close.focus();
      document.addEventListener('keydown', exDrawerKeys);
    }

    function exCloseFilters() {
      document.body.classList.remove('ex-filters-open');
      const drawer = document.getElementById('ex-drawer');
      const btn = document.getElementById('ex-filter-btn');
      if (drawer) drawer.setAttribute('aria-hidden', 'true');
      if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
      document.removeEventListener('keydown', exDrawerKeys);
    }

    function exDrawerKeys(e) {
      if (e.key === 'Escape') exCloseFilters();
    }

    // Sort is deliberately left alone: it is an ordering preference, not a
    // filter, so clearing the filters should not silently reorder the grid.
    function exClear() {
      exGroup = 'all';
      exStream = 'all';
      exFit = 'all';
      exQuery = '';
      const box = document.getElementById('ex-search');
      if (box) box.value = '';
      exRender();
    }

    function syncProgress() {
      lbRender();  // weekly contest leaderboards (scripts/contest.js)
      if (!appResults) return;
      const d = appResults, top = d.top_careers[0];
      pgRenderEvolution([d]);
      pgLoadEvolution();
      // The note is built only from the student's real results (spec §5.3 #6).
      const box = document.getElementById('pg-ai-note');
      const note = box && box.querySelector('.ai-note-text');
      if (note) {
        note.textContent = 'Your profile points towards ' + String(d.personality_type || 'your interests').replace(/^The /, 'the ').toLowerCase().replace(/^the /, 'the ') + '. ' +
          (top ? top.title + ' is your top career at ' + Math.round(top.match_pct) + '%. ' : '') +
          (d.stream_recommendation ? 'Your recommended stream is ' + cqStreamLabel(d) + '.' : '');
        box.hidden = false;
      }
    }

    // ── Roadmap (app.html#/roadmap) ──
    // The picker lists the careers the student's career quiz suggested
    // (appResults.top_careers, up to 5) and opens on the top match. Each pick
    // fetches that career's timeline from careerAPI (GET /roadmap?career=);
    // a career with no roadmap there yet answers 404 not_found.
    // The address stays a plain #/roadmap: the picked career is kept in the
    // tab's state, so a reload re-opens it; otherwise the top match. An old
    // #/roadmap/<career> link still opens that career, then tidies the address.
    let rmReq = 0, rmCareer = loadState().rmCareer || null;
    function rmLoad(career) {
      const sel = document.getElementById('rm-select');
      if (!sel || !window.CareerAPI) return;
      const careers = (appResults && appResults.top_careers) || [];
      sel.hidden = !careers.length;
      if (!careers.length) { rmMessage('Take the career quiz to see a roadmap for your top career matches.'); return; }
      const has = t => careers.some(c => c.title === t);
      const pick = has(career) ? career : has(rmCareer) ? rmCareer : careers[0].title;
      rmRemember(pick);
      appSetHash(appHash('roadmap'));
      sel.innerHTML = careers.map(c => '<option value="' + esc(c.title) + '">' + esc(c.title) + ' (' + Math.round(c.match_pct) + '%)</option>').join('');
      sel.value = pick;
      rmShow(pick);
    }

    // The career picker switches in place: no history entry, no address change.
    function rmPick(career) {
      const sel = document.getElementById('rm-select');
      if (sel) sel.value = career;
      rmRemember(career);
      rmShow(career);
    }
    function rmRemember(career) {
      rmCareer = career;
      saveState({ rmCareer: career });
    }

    function rmShow(career) {
      const req = ++rmReq;
      const match = ((appResults && appResults.top_careers) || []).find(c => c.title === career);
      document.getElementById('rm-career').textContent = career;
      rmRoad(document.getElementById('rm-timeline'), []);
      rmNote('Loading roadmap…');
      CareerAPI.me.roadmap(career).then(r => {
        if (req !== rmReq) return;
        rmNote('');
        rmRoad(document.getElementById('rm-timeline'), r.roadmap.steps);
      }, err => {
        if (req !== rmReq) return;
        rmNote(err.code === 'not_found'
          ? 'We\'re still writing the roadmap for ' + career + '. Pick another of your matches above.'
          : err.message);
      });
    }

    // The roadmap as a winding road (CSS: "Roadmap road" in css/components.css).
    // Drawn into #rm-timeline and, on the career detail page, #cd-timeline.
    // Everything shown comes from the roadmap's steps ({ period, title,
    // actions }); any number of stages and steps. Each stage is a numbered stop
    // with a card that opens to show its steps; all start closed. The first
    // stage is "now" ("You are here"). A stage with no steps has nothing to
    // open, so it is a plain card and isn't counted in the progress bar.
    // Each stop's colour and icon are styling picked by position: the RIASEC
    // pastels, and the last stop is always the briefcase (the job).
    const RR_COLORS = ['--r', '--i', '--a', '--s', '--e', '--c'];
    const RR_ICONS = ['book-open', 'compass', 'list-checks', 'graduation-cap'];
    function rmRoadIcon(i, n) { return i === n - 1 ? 'briefcase' : RR_ICONS[i] || 'star'; }

    function rmRoad(el, steps) {
      if (el._rrObs) { el._rrObs.disconnect(); el._rrObs = null; }
      steps = steps || [];
      if (!steps.length) { el.innerHTML = ''; return; }
      const n = steps.length, key = el.id || 'rr';
      const plural = k => k + (k === 1 ? ' step' : ' steps');
      const openable = steps.map(s => (s.actions || []).length > 0);
      const opens = openable.map((o, i) => o ? i : -1).filter(i => i >= 0);  // the stages with steps, one dot each
      const total = opens.length;
      el.innerHTML = '<div class="rr">' +
        (total ? '<div class="rr-progress no-print"><span class="rr-dots" aria-hidden="true">' + opens.map(() => '<i></i>').join('') + '</span>' +
          '<span class="rr-count" aria-live="polite"></span><button class="btn btn-ghost btn-sm rr-all" type="button"></button></div>' : '') +
        '<div class="rr-road"><svg class="rr-track" aria-hidden="true" data-allow-overlap><path class="rr-edge"/><path class="rr-asphalt"/><path class="rr-dash"/></svg><ol class="rr-stages">' +
        steps.map((s, i) => {
          const acts = s.actions || [], id = key + '-stage-' + (i + 1);
          const text = '<span class="rr-text">' + (s.period ? '<span class="rr-period">' + esc(s.period) + '</span>' : '') +
            '<span class="rr-title">' + esc(s.title || '') + '</span>' +
            (acts.length ? '<span class="rr-tease">' + plural(acts.length) + ' · tap to open</span>' : '') + '</span>';
          const ico = '<span class="rr-ico" aria-hidden="true">' + icon(rmRoadIcon(i, n)) + '</span>';
          return '<li class="rr-stage' + (i === 0 ? ' current' : '') + (acts.length ? '' : ' is-static') + '" style="--stage: var(' + RR_COLORS[i % RR_COLORS.length] + ')">' +
            '<div class="rr-slot"><span class="rr-pin" aria-hidden="true">' + String(i + 1).padStart(2, '0') +
              (i === 0 ? '<span class="rr-here">You are here</span>' : '') + '</span></div>' +
            '<div class="rr-card"><h3 class="rr-head">' +
              (acts.length
                ? '<button class="rr-top" type="button" aria-expanded="false" aria-controls="' + id + '">' + ico + text + '<span class="rr-chev" aria-hidden="true">' + icon('chevron-down') + '</span></button>'
                : '<span class="rr-top">' + ico + text + '</span>') +
            '</h3>' +
            (acts.length ? '<div class="rr-body" id="' + id + '"><div><ul>' + acts.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul></div></div>' : '') +
            '</div></li>';
        }).join('') +
        '</ol></div><p class="rr-finish">' + icon('trophy') + 'Finish line</p></div>';

      const road = el.querySelector('.rr-road'), cards = [...el.querySelectorAll('.rr-card')];
      const seen = new Set();
      function progress() {
        if (!total) return;
        const open = cards.filter(c => c.classList.contains('is-open')).length;
        el.querySelectorAll('.rr-dots i').forEach((d, k) => d.classList.toggle('on', seen.has(opens[k])));
        el.querySelector('.rr-count').textContent = seen.size === total
          ? (total === 1 ? 'Stage explored' : 'All ' + total + ' stages explored')
          : seen.size + ' of ' + total + (total === 1 ? ' stage' : ' stages') + ' explored';
        el.querySelector('.rr-all').textContent = open === total ? 'Close all' : 'Open all';
      }
      function toggle(i, open) {
        if (!openable[i]) return;
        const card = cards[i], btn = card.querySelector('.rr-top');
        if (open === undefined) open = !card.classList.contains('is-open');
        card.classList.toggle('is-open', open);
        btn.setAttribute('aria-expanded', String(open));
        card.querySelector('.rr-tease').textContent = plural(steps[i].actions.length) + (open ? ' · tap to close' : ' · tap to open');
        if (open) seen.add(i);
        progress();
      }
      el.querySelectorAll('.rr-stage').forEach((st, i) => {
        if (!openable[i]) return;
        st.querySelector('.rr-top').addEventListener('click', () => toggle(i));
        st.querySelector('.rr-pin').addEventListener('click', () => toggle(i));
      });
      const all = el.querySelector('.rr-all');
      if (all) all.addEventListener('click', () => {
        const open = cards.some((c, i) => openable[i] && !c.classList.contains('is-open'));
        steps.forEach((s, i) => toggle(i, open));
      });
      progress();

      // Layout and road, redone whenever a card changes size (a stage opening
      // or closing, a resize or layout switch, the page being shown). Only the
      // cards are observed: their size never depends on what this sets, so it
      // can't loop. Stroke widths and the layout switch live in the CSS.
      const stages = [...road.querySelectorAll('.rr-stage')], list = road.querySelector('.rr-stages');
      const paths = road.querySelectorAll('.rr-track path');
      function layout() {
        if (!road.isConnected) { obs.disconnect(); return; }
        const box = road.getBoundingClientRect();
        if (!box.width) return;
        const wide = getComputedStyle(road).getPropertyValue('--rr-wide').trim() === '1';
        // Wide layout: cards alternate sides, so each stage tucks up beside the
        // one before it. It starts at least RR_STEP below the previous stop and
        // clear of the card two back, on its own side.
        const RR_STEP = 124, RR_GAP = 16;
        let tops = [], ends = [], flowEnd = 0;
        stages.forEach((st, i) => {
          const h = st.offsetHeight;
          const top = !wide || i === 0 ? flowEnd
            : Math.max(tops[i - 1] + RR_STEP, i > 1 ? ends[i - 2] + RR_GAP : 0);
          st.style.marginTop = i && wide ? (top - flowEnd) + 'px' : '';
          tops.push(top); ends.push(top + h); flowEnd = top + h;
        });
        list.style.paddingBottom = wide ? Math.max(0, Math.max(...ends) - flowEnd) + 'px' : '';

        const rbox = road.getBoundingClientRect();
        const pts = [...road.querySelectorAll('.rr-pin')].map(p => {
          const r = p.getBoundingClientRect();
          return [r.left + r.width / 2 - rbox.left, r.top + r.height / 2 - rbox.top];
        });
        const mid = rbox.width / 2;
        const line = [[wide ? mid + 44 : pts[0][0], 0], ...pts, [wide ? mid : pts[n - 1][0], rbox.height]];
        let d = 'M' + line[0].map(Math.round).join(' ');
        for (let k = 1; k < line.length; k++) {
          const [x0, y0] = line[k - 1], [x1, y1] = line[k], h = (y1 - y0) / 2;
          d += ' C' + [x0, y0 + h, x1, y1 - h, x1, y1].map(v => Math.round(v * 10) / 10).join(' ');
        }
        paths.forEach(p => p.setAttribute('d', d));
      }
      const obs = el._rrObs = new ResizeObserver(layout);
      cards.forEach(c => obs.observe(c));
    }

    function rmMessage(text) {
      document.getElementById('rm-career').textContent = 'Your top career';
      rmRoad(document.getElementById('rm-timeline'), []);
      rmNote(text);
    }

    function rmNote(text) {
      const el = document.getElementById('rm-note');
      el.textContent = text;
      el.hidden = !text;
    }

    // ── My Career Space (app.html#/space) ──
    // A pill per career the student's career quiz suggested
    // (appResults.top_careers, up to 5), opening on the top match. Each pick
    // fetches that career's live feed from careerAPI (GET /career-news?career=):
    // four category lists, which the All tab merges. Feeds are kept for the
    // page's life, so switching back to a career is instant.
    const SP_ICON = { news: 'newspaper', jobs: 'briefcase', exams: 'graduation-cap', scholarships: 'star' };
    const spFeeds = {};
    // The feed shows the lead stories plus SP_PAGE cards, and SP_PAGE more per "Show more".
    const SP_PAGE = 24;
    let spCareer = null, spTab = 'all', spReq = 0, spShown = SP_PAGE;

    // career and tab come from the address (#/space/<career>?tab=jobs).
    function spLoad(career, tab) {
      if (!window.CareerAPI) return;
      const careers = (appResults && appResults.top_careers) || [];
      const pills = document.getElementById('sp-careers');
      if (!careers.length) {
        pills.innerHTML = document.getElementById('sp-tabs').innerHTML = document.getElementById('sp-feed').innerHTML = '';
        document.getElementById('sp-foot').hidden = true;
        spNote('');
        document.getElementById('sp-feed').innerHTML =
          '<div class="empty">' + illo('rocket', 'lg') +
          '<h2 class="empty-title">Your Career Space fills up after the quiz</h2>' +
          '<p class="empty-text">Take the career quiz and we\'ll bring you the latest news, jobs, exams and scholarships for each of your top career matches.</p>' +
          '<div class="cluster"><button class="btn btn-primary" onclick="cqStart()">Start the career quiz</button></div></div>';
        return;
      }
      if (careers.some(c => c.title === career)) spCareer = career;
      else if (!careers.some(c => c.title === spCareer)) spCareer = careers[0].title;
      spTab = tab || 'all';  // checked against the feed's categories once it loads
      spSyncHash();
      pills.innerHTML = careers.map(c =>
        '<button class="pill career-pill' + (c.title === spCareer ? ' active' : '') + '" type="button" role="tab" aria-selected="' +
        (c.title === spCareer) + '" data-career="' + esc(c.title) + '" onclick="spPick(this.dataset.career)">' +
        '<span class="pill-num career-pill-pct">' + esc(Math.round(c.match_pct)) + '%</span>' +
        '<span class="career-pill-name" title="' + esc(c.title) + '">' + esc(c.title) + '</span></button>').join('');
      spWatchEdges();
      spShow(spCareer);
    }

    function spShow(career) {
      spCareer = career;
      document.querySelectorAll('#sp-careers .career-pill').forEach(p => {
        const on = p.dataset.career === career;
        p.classList.toggle('active', on);
        p.setAttribute('aria-selected', on);
        if (on) spReveal(p);
      });
      spShown = SP_PAGE;
      if (spFeeds[career]) { spRender(); return; }
      const req = ++spReq;
      document.getElementById('sp-tabs').innerHTML = '';
      document.getElementById('sp-feed').innerHTML = spSkeleton();
      document.getElementById('sp-foot').hidden = true;
      spNote('Finding the latest for ' + career + '…');
      CareerAPI.me.careerNews(career).then(r => {
        spFeeds[career] = r;
        if (req === spReq) spRender();
      }, err => {
        if (req !== spReq) return;
        document.getElementById('sp-feed').innerHTML = '';
        spNote(err.code === 'not_found'
          ? 'We don\'t have a news feed for ' + career + ' yet. Pick another of your matches above.'
          : err.message, true);
      });
    }

    // Picking a career is a history entry; a tab only rewrites the address.
    function spPick(career) { appGo(appHash('space', career, { tab: spTab === 'all' ? null : spTab })); }
    function spSetTab(key) { spTab = key; spShown = SP_PAGE; spRender(); }
    function spSyncHash() {
      if (appView === 'space' && spCareer) appSetHash(appHash('space', spCareer, { tab: spTab === 'all' ? null : spTab }));
    }

    // The All tab: every category's items, a story filed under two of them
    // shown once (under the first), newest first.
    function spItems(feed) {
      if (spTab !== 'all') {
        const cat = feed.categories.find(c => c.key === spTab);
        return cat ? cat.items.map(it => Object.assign({ cat: cat.key }, it)) : [];
      }
      const seen = new Set(), out = [];
      feed.categories.forEach(c => c.items.forEach(it => {
        if (seen.has(it.url)) return;
        seen.add(it.url);
        out.push(Object.assign({ cat: c.key }, it));
      }));
      return out.sort((a, b) => (b.published_at || '').localeCompare(a.published_at || ''));
    }

    // Magazine layout: a lead story (the newest one with a photo from the
    // last 3 days, else the newest) with the next two beside it, then the
    // rest as cards under Today / This week / Earlier. Most items have no
    // photo (Google News never sends one), so a card reads fine without it.
    function spRender() {
      const feed = spFeeds[spCareer];
      if (!feed) return;
      if (spTab !== 'all' && !feed.categories.some(c => c.key === spTab)) spTab = 'all';
      spSyncHash();
      const total = new Set([].concat.apply([], feed.categories.map(c => c.items.map(it => it.url)))).size;
      const chip = (key, label, n) => '<button class="tab-btn filter-chip' + (spTab === key ? ' active' : '') + (n ? '' : ' is-empty') +
        '" type="button" role="tab" aria-selected="' + (spTab === key) + '"' + (n || spTab === key ? '' : ' disabled') + ' onclick="spSetTab(\'' + key + '\')">' +
        (SP_ICON[key] ? '<span class="sp-dot sp-cat-' + key + '" aria-hidden="true"></span>' : '') +
        label + ' <span class="fc-n chip-count">' + n + '</span></button>';
      const tabs = document.getElementById('sp-tabs');
      tabs.innerHTML = chip('all', 'All', total) +
        feed.categories.map(c => chip(c.key, esc(stripEmoji(c.label)), c.items.length)).join('');
      const activeTab = tabs.querySelector('.active');
      if (activeTab) spReveal(activeTab);

      const items = spItems(feed);
      const labels = {};
      feed.categories.forEach(c => { labels[c.key] = stripEmoji(c.label); });
      spNote(items.length ? '' : 'Nothing new here in the last few weeks. Check the other tabs, or come back in a few days.');

      let html = '', rest = items;
      if (items.length >= 4) {
        const recent = Date.now() - 3 * 864e5;
        const lead = items.find(it => spImg(it) && new Date(it.published_at) >= recent) || items[0];
        const side = items.filter(it => it !== lead).slice(0, 2);
        rest = items.filter(it => it !== lead && !side.includes(it));
        html += '<div class="sp-lead">' + spCard(lead, labels, 'lead') +
          '<div class="sp-lead-side">' + side.map(it => spCard(it, labels, 'side')).join('') + '</div></div>';
      }
      const shown = rest.slice(0, spShown);
      const today = new Date().setHours(0, 0, 0, 0), week = today - 6 * 864e5;
      const groups = [['Today', []], ['This week', []], ['Earlier', []]];
      shown.forEach(it => {
        const t = it.published_at ? new Date(it.published_at).getTime() : NaN;  // undated: Earlier
        groups[t >= today ? 0 : t >= week ? 1 : 2][1].push(it);
      });
      html += groups.filter(g => g[1].length).map(g =>
        '<section class="sp-group" aria-label="' + g[0] + '"><h2 class="sp-group-head">' + g[0] +
        ' <span class="sp-group-n">' + g[1].length + '</span></h2>' +
        '<div class="sp-grid">' + g[1].map(it => spCard(it, labels)).join('') + '</div></section>').join('');
      const left = rest.length - shown.length;
      if (left > 0) {
        html += '<div class="sp-more"><button class="btn btn-secondary" type="button" onclick="spMore()">Show ' +
          Math.min(left, SP_PAGE) + ' more <span class="chip-count">of ' + left + '</span></button></div>';
      }
      document.getElementById('sp-feed').innerHTML = html;
      spEdges();

      const foot = document.getElementById('sp-foot');
      foot.hidden = false;
      foot.textContent = (feed.sources && feed.sources.length ? 'Headlines from ' + feed.sources.join(' and ') : 'Live headlines') +
        (feed.updated_at ? ', updated ' + spAgo(feed.updated_at) : '') +
        '. Crackeer doesn\'t write these stories: check dates and eligibility on the official website before you apply.';
    }

    function spImg(it) { return it.image && /^https:\/\//i.test(it.image) ? it.image : ''; }

    // kind: 'lead', 'side' or nothing (a grid card).
    function spCard(it, labels, kind) {
      const url = /^https?:\/\//i.test(it.url) ? it.url : '#';
      const cat = SP_ICON[it.cat] ? it.cat : 'news';
      const img = kind === 'side' ? '' : spImg(it);
      const src = it.source || it.provider || '';
      const when = it.published_at ? spAgo(it.published_at) : '';
      return '<a class="sp-card sp-cat-' + cat + (kind ? ' sp-card-' + kind : '') + (img ? ' has-img' : '') +
        '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
        (img ? '<span class="sp-media"><img src="' + esc(img) + '" alt="" loading="' + (kind === 'lead' ? 'eager' : 'lazy') +
          '" referrerpolicy="no-referrer" onerror="spImgFail(this)"></span>' : '') +
        (kind === 'lead' ? '<span class="sp-lead-art" aria-hidden="true">' + icon(SP_ICON[cat]) + '</span>' : '') +
        '<span class="sp-body">' +
        '<span class="sp-kicker">' + icon(SP_ICON[cat], 'icon sp-kicker-icon') + esc(labels[it.cat] || it.cat) + '</span>' +
        '<span class="sp-title" dir="auto">' + esc(it.title) + '</span>' +
        '<span class="sp-meta">' +
        // <bdi>: a right-to-left source name mustn't reorder the line.
        (src ? '<bdi class="sp-src">' + esc(src) + '</bdi>' : '') +
        (src && when ? '<span aria-hidden="true">·</span>' : '') +
        (when ? '<span class="sp-when">' + esc(when) + '</span>' : '') +
        icon('external-link', 'icon sp-ext') + '</span></span>' +
        '<span class="visually-hidden"> (opens in a new tab)</span></a>';
    }

    // A photo that fails to load leaves the card as a no-photo card.
    function spImgFail(img) {
      const card = img.closest('.sp-card');
      if (card) card.classList.remove('has-img');
      img.parentNode.remove();
    }

    function spMore() {
      const cards = () => document.querySelectorAll('#sp-feed .sp-grid .sp-card');
      const before = cards().length;
      spShown += SP_PAGE;
      spRender();
      const next = cards()[before];
      if (next) next.focus({ preventScroll: true });
    }

    function spSkeleton() {
      const card = '<div class="sp-card sp-skel"><span class="sp-body"><span class="skeleton skeleton-pill"></span>' +
        '<span class="skeleton skeleton-line w-80"></span><span class="skeleton skeleton-line w-60"></span>' +
        '<span class="skeleton skeleton-line w-40"></span></span></div>';
      return '<div class="sp-grid" aria-hidden="true">' + card + card + card + '</div>';
    }

    // The career and category rows scroll sideways on small screens; a faded
    // edge shows there is more to scroll to.
    function spEdges() {
      document.querySelectorAll('#space .sp-scroll').forEach(el => {
        const max = el.scrollWidth - el.clientWidth;
        el.classList.toggle('fade-start', el.scrollLeft > 2);
        el.classList.toggle('fade-end', max - el.scrollLeft > 2);
      });
    }
    let spEdgesWatched = false;
    function spWatchEdges() {
      if (spEdgesWatched) return;
      spEdgesWatched = true;
      document.querySelectorAll('#space .sp-scroll').forEach(el => el.addEventListener('scroll', spEdges, { passive: true }));
      window.addEventListener('resize', spEdges, { passive: true });
    }
    // Scrolls a row sideways (never the page) so its selected pill is in view.
    function spReveal(el) {
      const row = el.parentElement;
      if (!row || row.scrollWidth <= row.clientWidth) return;
      const l = el.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft, r = l + el.offsetWidth;
      if (l < row.scrollLeft) row.scrollLeft = l - 44;  // clear the 40px faded edge
      else if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth + 44;
      spEdges();
    }

    function spAgo(iso) {
      const mins = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
      if (mins < 60) return mins <= 1 ? 'just now' : mins + ' min ago';
      const hrs = Math.round(mins / 60);
      if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
      const days = Math.round(hrs / 24);
      if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
      return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function spNote(text, retry) {
      const el = document.getElementById('sp-note');
      el.className = 'alert ' + (retry ? 'alert-error' : 'alert-info');
      el.innerHTML = '<span>' + esc(text) + '</span>' + (retry ? ' <button class="btn btn-secondary btn-sm sp-retry" onclick="spShow(spCareer)">' + icon('refresh-cw') + 'Try again</button>' : '');
      el.hidden = !text;
    }

    // "Top Match Evolution" compares the student's 2 saved career quiz runs
    // (GET /me/career-quiz/runs, newest first). A run this tab hasn't saved
    // yet (state.quizRun) is newer than the server's, so it becomes Latest and
    // the server's newest becomes Previous. Until the fetch answers — or if
    // it fails — only this tab's run is shown, as Latest.
    let pgEvolutionReq = 0;
    function pgLoadEvolution() {
      if (!isLoggedIn() || !window.CareerAPI || !CareerAPI.me.careerQuizRuns) return;
      const req = ++pgEvolutionReq;
      CareerAPI.me.careerQuizRuns().then(r => {
        if (req !== pgEvolutionReq) return;
        const saved = (r.results || []).map(run => run.results).filter(Boolean);
        const runs = loadState().quizRun && appResults ? [appResults].concat(saved) : saved;
        if (runs.length) pgRenderEvolution(runs.slice(0, 2));
      }, () => { });
    }

    // runs: appResults objects, newest first.
    function pgRenderEvolution(runs) {
      const box = document.getElementById('pg-evolution-rows');
      if (!box) return;
      const row = (label, top, latest) => !top ? '' :
        '<div class="list-row"><span class="icon-tile">' + icon(latest ? 'sparkles' : 'clock') + '</span>' +
        '<span class="grow"><span class="list-title">' + esc(top.title) + ', ' + esc(Math.round(top.match_pct)) + '%</span><br><span class="list-meta">' + label + ' quiz</span></span>' +
        (latest ? '<span class="badge fit-strong">Latest</span>' : '') + '</div>';
      const topOf = d => d && d.top_careers && d.top_careers[0];
      box.innerHTML = row('Latest', topOf(runs[0]), true) + row('Previous', topOf(runs[1]), false);
    }
