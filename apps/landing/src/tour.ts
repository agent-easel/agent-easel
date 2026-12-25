export function startTour(tour: HTMLElement) {
  const list = tour.querySelector("ol");
  const steps = [...tour.querySelectorAll("li")];
  if (!list) return;

  const travel = () => tour.offsetHeight - list.offsetHeight;
  const update = () => {
    const passed = list.getBoundingClientRect().top - tour.getBoundingClientRect().top;
    const current = Math.round((passed / Math.max(travel(), 1)) * (steps.length - 1));
    steps.forEach((step, index) => {
      step.dataset["step"] = index < current ? "past" : index === current ? "current" : "next";
    });
  };

  list.addEventListener("click", (event) => {
    const index = steps.findIndex((step) => step.contains(event.target as Node));
    if (index < 0 || getComputedStyle(list).position !== "sticky") return;
    const start =
      tour.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(list).top);
    scrollTo({ top: start + (travel() * index) / (steps.length - 1) });
  });
  tour.dataset["scroll"] = "";
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", update);
  update();
}
