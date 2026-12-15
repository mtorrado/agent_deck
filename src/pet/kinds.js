// Las mascotas que hay para elegir. Solo nombres: lo usan tanto la ventana principal
// (el menú) como la de la mascota, y así la principal no carga los modelos.
export const PET_KINDS = [
  { id: "programador", label: "Developer" },
  { id: "templario", label: "Knight" },
  { id: "patito", label: "Rubber Duck" },
  { id: "cubo", label: "Rubik Cube" },
];

/** La mascota elegida (`id` guardado), o la primera si no vale. */
export const petKind = (id) => PET_KINDS.find((kind) => kind.id === id) ?? PET_KINDS[0];
