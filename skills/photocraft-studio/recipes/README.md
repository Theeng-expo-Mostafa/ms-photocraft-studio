# Recipes Directory

Active learned recipes live in:
`E:\Programs\PhotoCraft-Mobde3\studio-brain\learned_recipes.json`

Use the MCP tools `run_recipe(recipe_name, params)` and `save_learned_recipe(name, steps, notes, description, defaults)` so all recipes remain centralized and atomically updated.

Placeholder syntax inside recipe step `params`:
- Exact value placeholder: `"width": "{{width}}"` preserves native JSON types (int, bool, list, dict).
- Inline string placeholder: `"name": "Card - {{title}}"` interpolates as text.
