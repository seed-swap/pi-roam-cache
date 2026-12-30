// The chip's three icons, told apart by shape as well as color. The paths are Google's Material Symbols (Apache-2.0), as
// Pi Roam's own icons are; its icon set for plugins has none of these.

/** One icon, sized and colored by its place; what it means is said by the text or label beside it. */
function Glyph({ path }: { readonly path: string }) {
	return (
		<svg aria-hidden="true" fill="currentColor" viewBox="0 -960 960 960">
			<path d={path} />
		</svg>
	);
}

/** A solid flame: Pi keeps the cache warm. */
export function FlameIcon() {
	return (
		<Glyph path="M480-816v119q0 30 21 51t51 21q17 0 31.5-7t24.5-20l16-20q64 38 104 118.5T768-384q0 120-84 204T480-96q-120 0-204-84t-84-204q0-112 76-226.5T480-816Z" />
	);
}

/** A flame struck out: still warm, but nobody keeps it so. */
export function FlameOffIcon() {
	return (
		<Glyph path="M768-89 90-768l51-51 339 339 339 340-51 51Zm-23-229-56-56q4-14 5.5-28.5T696-432q0-51-17.5-100.5T628-624q-17 11-35.5 17t-40.5 6q-52 0-91.5-32T411-716l-16 16-16 16-51-51q32-35 70-67.5t82-61.5v119q0 30 21 51t51 21q17 0 31.5-7t24.5-20l16-20q64 38 104 118.5T768-432q0 30-6 59t-17 55ZM480-144q-120 0-204-84t-84-204q0-61 23-123.5T282-678l51 52q-34 48-51.5 96T264-432q0 46 19.5 87.5T338-271q-1-5-1.5-10t-.5-10q0-27 10-51t27-42l95-107 49 50-90 105q-9 10-14 22t-5 26q0 30 21 51t51 21q30 0 51-21t21-51q0-14-5-26t-14-22l47-43 124 125q-39 51-97 80.5T480-144Z" />
	);
}

/** A snowflake: the cache expired. */
export function SnowflakeIcon() {
	return (
		<Glyph path="M444-96v-165L316-133l-51-51 179-178v-82h-82L183-265l-51-51 129-128H96v-72h165L133-644l51-51 178 179h82v-82L265-776l51-51 128 128v-165h72v165l128-129 51 51-179 179v82h82l178-179 51 51-128 128h165v72H699l129 128-51 51-179-179h-82v82l179 179-51 51-128-129v165h-72Z" />
	);
}
