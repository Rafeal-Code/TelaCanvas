// What Studio's answer to a preview means for preflight. Studio refuses to run any plan that still
// has an "error" conflict when the request is actually submitted (its 防呆保护, see
// generation_runner._raise_if_plan_blocked), whatever its "readiness" said, so those are blockers
// here, in Studio's own words; "warn" ones are advice. A named recipe gets one plain line first
// when the LoRA it asks for was not what Studio resolved.
import { recipeRequirementMissed, type StudioRecipe } from '../core/studio-recipes';
import type { PreviewResult } from './tela-client';

export interface StudioFindings {
  blockers: string[];
  warnings: string[];
}

export function studioFindings(preview: PreviewResult, recipe: StudioRecipe | undefined, alreadyBlocked: readonly string[] = []): StudioFindings {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const seen = new Set(alreadyBlocked);
  let explained = false;
  if (recipe && preview.effective) {
    const missed = recipeRequirementMissed(recipe, preview.effective);
    if (missed) {
      blockers.push(missed);
      seen.add(missed);
      explained = true;
    }
  }
  let sawError = false;
  for (const c of preview.conflicts) {
    if (c.severity === 'error') sawError = true;
    if (seen.has(c.message)) continue;
    seen.add(c.message);
    (c.severity === 'error' ? blockers : warnings).push(c.message);
  }
  // Studio said "has errors" but nothing quotable turned up: still a stop, since the submit would be refused.
  if (preview.hasErrors && !sawError && !explained) blockers.push('Studio 的防呆检查没通过这条参数，提交会被拒绝');
  return { blockers, warnings };
}
