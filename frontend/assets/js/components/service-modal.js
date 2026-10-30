// Service details pop-up (index.html, pages/services.html).
// Each service card is a <button class="media" data-title data-desc data-photo>.
const modal = document.getElementById('serviceModal');

if (modal) {
  const photo = document.getElementById('modalPhoto');
  const title = document.getElementById('modalTitle');
  const desc = document.getElementById('modalDesc');

  document.querySelectorAll('.media').forEach((btn) => {
    btn.addEventListener('click', () => {
      title.textContent = btn.dataset.title;
      desc.textContent = btn.dataset.desc;
      photo.className = 'photo modal-photo ' + btn.dataset.photo;
      modal.showModal();
    });
  });

  // Close with the X, the Book button, or a click outside the box (Esc works too).
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close]')) modal.close();
  });
}
