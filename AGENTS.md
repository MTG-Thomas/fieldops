# Repository guidance

## Secret protection

The local ggshield secret gate was retired on 2026-12-02 by owner decision.
This repository has no CI secret scan, so secret protection relies on GitHub
secret scanning with push protection and on review; agents must still never
commit credentials.
