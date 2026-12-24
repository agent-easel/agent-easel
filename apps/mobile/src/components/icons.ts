import addImage from "../assets/icons/add-image.svg";
import check from "../assets/icons/check.svg";
import copy from "../assets/icons/copy.svg";
import externalLink from "../assets/icons/external-link.svg";
import keyboard from "../assets/icons/keyboard.svg";
import lock from "../assets/icons/lock.svg";
import plus from "../assets/icons/plus.svg";
import rotate from "../assets/icons/rotate-ccw.svg";
import scan from "../assets/icons/scan-qr-code.svg";
import search from "../assets/icons/search.svg";
import settings from "../assets/icons/settings.svg";

export const ControlIcon = {
  addImage: { sfSymbol: "photo.badge.plus", icon: addImage },
  copied: { sfSymbol: "checkmark", icon: check },
  copy: { sfSymbol: "doc.on.doc", icon: copy },
  external: { sfSymbol: "arrow.up.right.square", icon: externalLink },
  keyboard: { sfSymbol: "keyboard", icon: keyboard },
  lock: { sfSymbol: "lock", icon: lock },
  newRun: { sfSymbol: "plus", icon: plus },
  scan: { sfSymbol: "qrcode.viewfinder", icon: scan },
  search: { sfSymbol: "magnifyingglass", icon: search },
  settings: { sfSymbol: "gearshape", icon: settings },
  startAgain: { sfSymbol: "arrow.counterclockwise", icon: rotate },
} as const;
