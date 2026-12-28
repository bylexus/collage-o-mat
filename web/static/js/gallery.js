// Large view of the examples: opens the links of the gallery in a dialog.
// Without this script, a link opens the image file.

const links = [...document.querySelectorAll('a[data-example]')];
const viewer = document.getElementById('viewer');
const stage = document.getElementById('viewer-stage');
const caption = document.getElementById('viewer-caption');
const count = document.getElementById('viewer-count');

let current = 0;
/** The link that opened the dialog; it gets the focus back. */
let opener = null;

function show(index) {
  current = (index + links.length) % links.length;
  const link = links[current];
  const picture = link.querySelector('picture').cloneNode(true);
  // The image fills the window: let the browser select a larger file.
  picture.querySelectorAll('source').forEach((source) => (source.sizes = '95vw'));
  picture.querySelector('img').loading = 'eager';
  stage.replaceChildren(picture);
  caption.textContent = link.dataset.caption;
  count.textContent = `${current + 1} / ${links.length}`;
}

function open(event) {
  // Leave "open in a new tab" and similar to the browser.
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  opener = event.currentTarget;
  show(links.indexOf(opener));
  viewer.showModal();
}

if (typeof viewer.showModal === 'function') {
  for (const link of links) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', open);
  }
}

document.getElementById('viewer-previous').addEventListener('click', () => show(current - 1));
document.getElementById('viewer-next').addEventListener('click', () => show(current + 1));
document.getElementById('viewer-close').addEventListener('click', () => viewer.close());

viewer.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    show(current - 1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    show(current + 1);
  }
});

// The dialog fills the window: a click next to the image and the buttons is a click on the backdrop.
viewer.addEventListener('click', (event) => {
  if (!event.target.closest('button, img, p')) {
    viewer.close();
  }
});

viewer.addEventListener('close', () => {
  stage.replaceChildren();
  opener?.focus();
});
