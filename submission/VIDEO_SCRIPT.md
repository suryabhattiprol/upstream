# Upstream demo video script (about 80 seconds)

Screen capture of the site at desktop width with a voice-over. No footage or
pictures of flood damage. Total narration is about 175 words, which fits 80
seconds at a calm pace.

| Time | On screen | Narration |
|---|---|---|
| 0:00 to 0:10 | First screen. Headline, then the red-brown result box. | "Basin tools show where your water comes from. Upstream tries to show roughly when. It was tested once, and it failed, so start there." |
| 0:10 to 0:24 | Hunt basin on the map. Move the pointer over a near square, then a far one. | "This is the land that drains to the Guadalupe River at Hunt, Texas. Each square is coloured by how long the model says its water takes to reach the gauge." |
| 0:24 to 0:34 | Click near a different creek. The new basin draws. | "Click near any creek in the Texas Gulf basins and it draws that basin from live USGS river data." |
| 0:34 to 0:50 | July 4 replay, Hunt, press Replay. Let it run to the two peak lines. | "Here is the radar rain of July 4, 2025. The model carries it downstream, beside the USGS flow record, which at Hunt was reconstructed after the flood." |
| 0:50 to 1:08 | Scroll to the test tables. Hold on the gauge to gauge table. | "Against a published paper, the modelled peak was 31 minutes late at Hunt, about 2 hours late at Kerrville and about 4 hours late at Comfort. Between gauges it took 1.5 to 2.2 times as long as the real flood." |
| 1:08 to 1:20 | "Who it is for", then the footer line. | "So this is an experiment, not a warning tool. It gives timing only. Do not use it for safety decisions. For warnings, use the National Weather Service." |

## Recording notes

- Build and serve first: `npm run build`, then `npm run preview`.
- Pick the second creek before recording and confirm it draws, because it
  depends on the live USGS service.
- Keep the whole result box readable for the first 10 seconds.
