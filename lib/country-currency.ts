import { countries, getEmojiFlag } from "countries-list";
import { getCurrency } from "countries-list/currencies";

export type CountryCurrencyOption = {
  code: string;
  name: string;
  flag: string;
  currencyCode: string;
  currencyName: string;
  currencySymbol: string;
  currencyDecimals: number;
};

export const COUNTRY_OPTIONS: CountryCurrencyOption[] = Object.entries(countries)
  .flatMap(([code, country]) => {
    const availableCodes = Array.isArray(country.currency) ? country.currency : [];
    const currencyCode = availableCodes.find(candidate => {
      const currency = getCurrency(candidate as never);
      return Boolean(currency && !currency.withdrawn);
    }) || availableCodes[0];
    if (!currencyCode) return [];

    const currency = getCurrency(currencyCode as never);
    if (!currency) return [];

    return [{
      code,
      name: country.name,
      flag: getEmojiFlag(code as never),
      currencyCode,
      currencyName: currency.name,
      currencySymbol: currency.symbol,
      currencyDecimals: currency.decimals,
    }];
  })
  .sort((a, b) => a.name.localeCompare(b.name));

export function getCountryOption(code: string | null | undefined) {
  if (!code) return undefined;
  return COUNTRY_OPTIONS.find(country => country.code === code.toUpperCase());
}

export function formatProductPrice(amount: string | number | null | undefined, currencyCode: string | null | undefined) {
  if (amount === null || amount === undefined || amount === "" || !currencyCode) return "";
  const value = Number(amount);
  if (!Number.isFinite(value)) return "";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: getCurrency(currencyCode as never)?.decimals ?? 2,
    }).format(value);
  } catch {
    return `${currencyCode} ${value.toLocaleString()}`;
  }
}

export function getBrowserCountryCode() {
  if (typeof navigator !== "undefined") {
    try {
      const region = new Intl.Locale(navigator.language).region;
      if (region && getCountryOption(region)) return region;
    } catch {
      // The browser locale may not include a valid ISO region.
    }
  }
  return "NG";
}
