const PHONE_SCALE = 1.15;

export const phone = (points: number) => Math.round(points * PHONE_SCALE * 100) / 100;
