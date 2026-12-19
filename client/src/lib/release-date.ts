const calendar = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

export function releaseDate(isoDate: string) {
	return calendar.format(new Date(isoDate));
}
