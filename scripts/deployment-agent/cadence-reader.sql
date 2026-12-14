-- Application-owned cadence data. No write or future-column privileges.
GRANT SELECT (id, "activatedAt", "plantDefinitionId", activity, status, interval, unit)
  ON public."PlantDefinitionCareCadence" TO axil_worker;
