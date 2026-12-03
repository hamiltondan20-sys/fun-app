# Budget on researched days: what option A would look like (draft)

October 19, 2026. Research only: the planner is unchanged. The evidence is in `budget-meals-2026-10-19.json`.
This draft is for the owner's Budget decision:

- **A:** with Budget chosen, swap each fine-dining meal for a checked, cheaper one nearby.
- **B:** say plainly that Budget doesn't change researched days.

## How A would work

- **What changes:** when Budget is chosen, each day's fine-dining stop becomes the cheaper meal below.
- **Same rules as checked alternates:**
  - The new place takes the old stop's time.
  - Travel times are recalculated.
  - The day's summary text is rewritten.
  - The swap isn't made on a date the place is closed.
  - A must-have the traveller named is kept.
- **Prices:** the planner would quote a price only where the venue publishes one. Otherwise it would only describe the
  meal as casual.
- **Approval:** new places need the owner's approval, like every other source review.

## Proposed swaps (one per slot; backups in the JSON)

| City | Instead of | Cheaper option | Hours (venue's own site) | Price evidence | Notes |
|---|---|---|---|---|---|
| Paris | Le Jules Verne (dinner at the Eiffel Tower) | **Les Cocottes**, 135 rue Saint-Dominique | Daily 12:00–22:30 | Set menu €45; dish of the week €22 | About 10 min on foot. Its English footer shows template text; the French hours were used. |
| Paris | Frenchie (set dinner, rue du Nil) | **Bouillon Julien**, 16 rue du Faubourg Saint-Denis | Daily 11:45–00:00 | Mains up to €14.20; starters from €3.80 | About 10 min on foot. Bookable; walk-ins welcome. Backup: Bouillon Chartier (mains from €7, no reservations). |
| London | Core by Clare Smyth (tasting menu) | **Franco Manca**, 111 Westbourne Grove | Mon–Thu 12–22, Fri–Sat 12–23, Sun 12–22 | Lunch deal £12.50; pizza prices not readable | About 12–15 min on foot. The backup, Granger & Co., is already that day's breakfast, so it isn't used. |
| London | Rules (Maiden Lane) | **Homeslice**, 13 Neal's Yard | Daily 12–22 | Slices £6–6.50; whole pizzas £29–38 | About 8 min on foot. Walk-in only. |
| Berlin | Restaurant Tim Raue | **Jolesch**, Muskauer Strasse 1 | Daily 17–22 | Schnitzel €22.50, Käsespätzle €21 (Sept 2026 menu) | About 7 min from Markthalle Neun. Moderately priced rather than cheap. |
| Berlin | Nobelhart & Schmutzig (tasting menu) | **Augustiner am Gendarmenmarkt**, Charlottenstrasse 55 | Daily, kitchen from 12:00 (closing not published) | Schweinebraten €15.90, goulash €24.50 | About 15 min on foot. Its pages give two opening times (11:00 and 12:00). |
| Hong Kong | Lung King Heen (dinner after the Star Ferry) | **Tim Ho Wan**, MTR Hong Kong Station | 09:00–21:00 | Not published (dim sum chain) | About 10 min from Central Pier. Closes at 9 PM; the Shake Shack in the same IFC complex is the backup if the ferry runs late. |
| Hong Kong | Duddell's (lunch) | **Mak's Noodle**, 77 Wellington Street | 11:30–21:00 | Not published | About 8 min on foot, uphill. |
| Singapore | Candlenut (lunch, Dempsey) | **Park Side** (PS.Cafe), Nassim Gate Visitor Centre, Botanic Gardens | Daily 08:00–21:00, last order 20:00 | Mains SGD 22–28 + GST (Oct 2026 menu) | Inside the gardens, so lunch is closer than Candlenut. Walk-in only. |
| Singapore | National Kitchen by Violet Oon (lunch) | **Market Street Hawker Centre**, 86 Market Street (CapitaSpring) | Not published; NEA cleaning closure 26–27 Dec 2026 | Not published (hawker stalls) | About 12 min on foot. Managed by NEA. |

## Before applying

- **Hong Kong price evidence:** neither Hong Kong pick publishes prices. "Cheaper" rests on the type of place only, and
  the planner would say "casual" rather than quote anything.
- **Hours still needed:**
  - Augustiner and Market Street need closing times or hours. Augustiner's are published as "from 11"/"from 12" only;
    Market Street's aren't published at all.
  - The planner would mark these unknown, as it does for other places that don't publish hours.
- **2027 dates:** every pick would get hours to 30 June 2027 and timed journeys, as the 2027 re-check did for the
  other places.

## Already cheap and unchanged

Some meals need no Budget swap:
- the market and hawker meals: Markthalle Neun, Borough Market, Maxwell Food Centre
- the walk-in lunches: Padella, Clamato, Breizh Café
- the casual chains: Dishoom, Flat Iron
