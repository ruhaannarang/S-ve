export const REACTIONS = [
  { type: "heart", label: "Love" },
  { type: "laugh", label: "Haha" },
  { type: "amazed", label: "Amazed" },
  { type: "shocked", label: "Shocked" },
  { type: "care", label: "Care" },
  { type: "celebrate", label: "Celebrate" },
];

export const REACTION_MAP = Object.fromEntries(REACTIONS.map((item) => [item.type, item]));
