# Template Studio Specification

## Template categories
- Premium product commercial.
- Product showcase.
- Affiliate/UGC ad.
- Product review.
- Problem-solution ad.
- Product comparison.
- Cinematic trailer/storytelling.
- Educational explainer.
- Podcast/social clip.
- Motivational/listicle.

## Template package
A template is a versioned declarative package:
- manifest.json
- blueprint.json
- preview image/video
- license/attribution
- optional fonts/assets with license metadata

Blueprint defines sequence settings, tracks, scene blocks, clip placeholders, timing rules, text slots, audio slots, transitions, effects and export presets.

## Required slots
Examples: product image/video, brand name, product name, benefits, CTA, logo, voice-over, music, B-roll. Required slots must be validated before instantiation.

## Template workflow
Browse → preview → select → fill slots → choose aspect ratio → AI adaptation proposal → review → instantiate timeline → edit → render.

## Bundled MVP templates
1. Premium product commercial 30s.
2. Affiliate/UGC product promotion 30–45s.
3. Educational/social short 45–60s.

## Constraints
- Never embed unlicensed third-party media/fonts/music.
- Preserve source template and create a project-specific instance.
- Aspect-ratio adaptation must be reviewable; no silent destructive crop.
- Duration changes must recalculate scene timing and transitions.
