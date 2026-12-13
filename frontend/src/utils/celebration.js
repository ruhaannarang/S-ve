export const BOND_CELEBRATE_EVENT = "sve-bond-celebrate";

export const triggerBondCelebration = (title, subtitle = "") => {
  window.dispatchEvent(
    new CustomEvent(BOND_CELEBRATE_EVENT, {
      detail: { title, subtitle },
    }),
  );
};
