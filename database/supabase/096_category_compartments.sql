-- 096_category_compartments.sql
-- Allows a single category to span multiple compartments on its assigned shelf
-- while keeping shelf_column / shelf_row synced to the primary (first) compartment
-- for backward compatibility.

ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS shelf_compartments JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE categories
   SET shelf_compartments = jsonb_build_array(
         jsonb_build_object('column', shelf_column, 'row', shelf_row)
       )
 WHERE shelf_compartments = '[]'::jsonb
    OR jsonb_typeof(shelf_compartments) <> 'array'
    OR jsonb_array_length(shelf_compartments) = 0;

ALTER TABLE categories
  DROP CONSTRAINT IF EXISTS chk_categories_shelf_compartments_array;

ALTER TABLE categories
  ADD CONSTRAINT chk_categories_shelf_compartments_array
  CHECK (jsonb_typeof(shelf_compartments) = 'array');
