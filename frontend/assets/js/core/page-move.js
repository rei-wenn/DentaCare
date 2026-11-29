// Moving between Home, About, Services and Contact: the page slides the way
// the nav reads. Going to a link further right, the old page eases out to the
// left and the new one comes in from the right; going back left, the reverse.
// The header stays put (layout.css names it site-header). base.css
// "Page move" draws it from the two view-transition types set here.
//
// A classic script in <head>, so the pagereveal listener is in place before
// the new page's first frame. Any other move (Log in, Book, the portal) keeps
// the plain cross-fade, and so does a browser without cross-document view
// transitions or the Navigation API.
(function () {
  var ORDER = ['', 'about.html', 'services.html', 'contact.html'];

  /** The page's place in the nav, or -1 when it isn't one of the four. */
  function place(url) {
    try {
      var path = new URL(url, location.href).pathname;
      var name = path.slice(path.lastIndexOf('/') + 1);
      if (/\/pages\/[^/]*$/.test(path) && (name === '' || name === 'index.html')) return -1;
      if (name === 'index.html') name = '';
      return ORDER.indexOf(name);
    } catch (e) {
      return -1;
    }
  }

  window.addEventListener('pagereveal', function (event) {
    var swap = event.viewTransition;
    var activation = window.navigation && window.navigation.activation;
    if (!swap || !swap.types || !activation || !activation.from) return;
    var from = place(activation.from.url);
    var to = place(location.href);
    if (from < 0 || to < 0 || from === to) return;
    swap.types.add('page-move', to > from ? 'page-forward' : 'page-back');
  });
})();
