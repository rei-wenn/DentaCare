// Admin dashboard sidebar: shows one section at a time.
// Reads the existing sections inside #dashboard, so no HTML restructuring is needed.
const dash = document.getElementById('dashboard');

if (dash) {
    const panels = [...dash.children].filter(
        (el) => el.tagName === 'DIV' && el.querySelector('h2')
    );

    const slug = (t) =>
        t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    const side = document.createElement('nav');
    side.className = 'admin-side';
    side.setAttribute('aria-label', 'Dashboard sections');

    const main = document.createElement('div');
    main.className = 'admin-main';

    const items = panels.map((panel) => {
        const title = panel.querySelector('h2').textContent.trim();
        const id = slug(title);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = title;
        // <base href="../"> would break <a href="#..."> links, so these are buttons.
        btn.addEventListener('click', () => {
            location.hash = 'tab-' + id;
        });
        side.append(btn);
        main.append(panel);
        return { id, panel, btn };
    });

    dash.append(side, main);
    dash.classList.add('has-side');

    function show() {
        const wanted = location.hash.replace('#tab-', '');
        const current = items.find((i) => i.id === wanted) || items[0];
        items.forEach((i) => {
            const on = i === current;
            i.panel.hidden = !on;
            if (on) i.btn.setAttribute('aria-current', 'true');
            else i.btn.removeAttribute('aria-current');
        });
    }

    window.addEventListener('hashchange', show);
    show();
}