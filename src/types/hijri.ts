export interface HijriDay {
    hijri: {
        day: string;
        month: { en: string };
        year: string;
    };
    gregorian: {
        day: string;
        date: string;
        weekday: { en: string };
    };
}