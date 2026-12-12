ALTER TABLE "FertilizerRecipe" ADD COLUMN "archivedAt" TIMESTAMP(3), ADD COLUMN "supersededById" TEXT;
ALTER TABLE "FertilizerRecipe" ADD CONSTRAINT "FertilizerRecipe_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "FertilizerRecipe"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "IntegrationMutationPreview" ADD COLUMN "deniedAt" TIMESTAMP(3);
-- Enforce retired-recipe integrity even for legacy/browser assignment writers.
CREATE FUNCTION axildb_check_recipe_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."fertilizerRecipeId" IS NOT NULL AND EXISTS (SELECT 1 FROM "FertilizerRecipe" WHERE id = NEW."fertilizerRecipeId" AND "archivedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'Archived recipes cannot receive assignments';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER retired_recipe_guide BEFORE INSERT OR UPDATE OF "fertilizerRecipeId" ON "PlantHusbandryGuide" FOR EACH ROW EXECUTE FUNCTION axildb_check_recipe_assignment();
CREATE TRIGGER retired_recipe_override BEFORE INSERT OR UPDATE OF "fertilizerRecipeId" ON "PlantHusbandryOverride" FOR EACH ROW EXECUTE FUNCTION axildb_check_recipe_assignment();
