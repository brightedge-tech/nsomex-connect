INSERT INTO public.professions (category_id, name, slug, description, name_fr, description_fr, icon, is_active, sort_order)
VALUES
  ('06546639-1386-4b9e-ac32-c66d23802550', 'Nail Technician', 'nail-technician', 'Manicures, pedicures, nail care and nail art.', 'Prothésiste ongulaire', 'Manucure, pédicure, soins et décoration des ongles.', 'sparkles', true, 10),
  ('531629fb-74cb-4fc9-88dc-9e65ebacc3d6', 'Massage Therapist', 'massage-therapist', 'Professional massage and relaxation services.', 'Massothérapeute', 'Services professionnels de massage et de relaxation.', 'hand-heart', true, 20)
ON CONFLICT (category_id, slug) DO UPDATE
SET name = EXCLUDED.name,
    description = EXCLUDED.description,
    name_fr = EXCLUDED.name_fr,
    description_fr = EXCLUDED.description_fr,
    icon = EXCLUDED.icon,
    is_active = true,
    sort_order = EXCLUDED.sort_order;