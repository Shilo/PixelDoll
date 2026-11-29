const theme = document.querySelector("#theme");
theme.addEventListener("click", () => {
  const light = theme.getAttribute("aria-pressed") !== "true";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  theme.setAttribute("aria-pressed", String(light));
});
theme.hidden = false;

const sprite = document.querySelector("#sprite");
const helmet = document.querySelector("#helmet");
const wearHelmet = document.querySelector("#wear-helmet");
const frame = document.querySelector("#frame");

function updateSprite() {
  const selectedFrame = Number(frame.value);
  helmet.hidden = !wearHelmet.checked;
  sprite.style.setProperty("--frame-offset", `${(1 - selectedFrame) * 12.5}%`);
  const gear = wearHelmet.checked
    ? "with the Steel helmet"
    : "without equipment";
  sprite.setAttribute(
    "aria-label",
    `Adventurer ${gear}, South Walk frame ${selectedFrame}`,
  );
}

wearHelmet.addEventListener("change", updateSprite);
frame.addEventListener("change", updateSprite);
updateSprite();
document.querySelector(".sample-controls").hidden = false;

const { quotes, budget } = trialCosts;
document.querySelector("#budget").textContent = `${budget.join("–")} gens`;
document.querySelector("#budget-line").hidden = false;
const quote = document.querySelector("#quote");
const quoteDetails = document.querySelector("#quote-details");
const review = document.querySelector("#review");
const consent = document.querySelector("#consent");

for (const [id, option] of Object.entries(quotes)) {
  quote.add(new Option(option.label, id));
}

function quoteParagraphs({ label, estimate, scope, basis }) {
  const heading = document.createElement("p");
  const price = document.createElement("strong");
  price.textContent = estimate;
  heading.append(`${label} · `, price);
  const target = document.createElement("p");
  target.textContent = scope;
  const note = document.createElement("p");
  note.textContent = basis;
  return [heading, target, note];
}

function updateQuote() {
  quoteDetails.replaceChildren(...quoteParagraphs(quotes[quote.value]));
  consent.hidden = true;
  consent.replaceChildren();
  review.setAttribute("aria-expanded", "false");
}

review.addEventListener("click", () => {
  const open = consent.hidden;
  consent.hidden = !open;
  review.setAttribute("aria-expanded", String(open));
  if (!open) return;
  const message = document.createElement("p");
  message.textContent =
    "Offline review only. In Studio, review the scope, current estimate and both balances after connecting. PixelLab can charge USD credits, and a generation estimate does not authorize a dollar charge. Stop if you only consent to spending subscription gens and the payment source is uncertain. Check Activity before another attempt.";
  consent.replaceChildren(...quoteParagraphs(quotes[quote.value]), message);
});

quote.addEventListener("change", updateQuote);
for (const link of document.querySelectorAll("[data-quote]")) {
  link.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    quote.value = link.dataset.quote;
    updateQuote();
    requestAnimationFrame(() => quote.focus());
  });
}
updateQuote();
document.querySelector("#quote-controls").hidden = false;
