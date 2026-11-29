const heroImage = document.querySelector(".hero-image");
const revealHero = () => {
  if (heroImage.naturalWidth) heroImage.hidden = false;
};
heroImage.addEventListener("load", revealHero);
if (heroImage.complete) revealHero();
