import { startLiveRun } from "./live-run.ts";
import { startTour } from "./tour.ts";

const liveRun = document.querySelector<HTMLElement>(".live-run");
if (liveRun) startLiveRun(liveRun);

const tour = document.querySelector<HTMLElement>(".tour");
if (tour) startTour(tour);

for (const tile of document.querySelectorAll<HTMLElement>(".tile")) {
  tile.addEventListener("pointermove", (event) => {
    const { left, top } = tile.getBoundingClientRect();
    tile.style.setProperty("--light-x", `${event.clientX - left}px`);
    tile.style.setProperty("--light-y", `${event.clientY - top}px`);
  });
}
