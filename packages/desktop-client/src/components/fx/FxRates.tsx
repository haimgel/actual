import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';

import { SettingsRow } from '#components/settings/SettingsRow';

// Banks publish on business days; a rate older than this means the feed has
// stopped, and every converted figure is drifting from the market
const STALE_AFTER_BUSINESS_DAYS = 3;

function businessDaysSince(date: string) {
  const today = monthUtils.currentDay();
  let count = 0;
  let day = monthUtils.addDays(date, 1);
  while (day <= today) {
    const weekday = monthUtils.parseDate(day).getDay();
    if (weekday !== 0 && weekday !== 6) {
      count++;
    }
    day = monthUtils.addDays(day, 1);
  }
  return count;
}

type LatestRate = {
  currency: string;
  rate: number | null;
  date: string | null;
};

// The latest rate of each account currency against the base, and whether it
// is current: every converted figure in the budget rests on these.
export function FxRates({ base }: { base: string }) {
  const { t } = useTranslation();
  const [rates, setRates] = useState<LatestRate[]>([]);

  useEffect(() => {
    let current = true;
    void send('fx-rates-latest').then(result => {
      if (current) {
        setRates(result);
      }
    });
    return () => {
      current = false;
    };
  }, [base]);

  if (rates.length === 0) {
    return null;
  }
  return (
    <SettingsRow
      title={t('Exchange rates')}
      description={t(
        'The latest rate of each account currency, which every converted amount rests on. Red when the feed has fallen behind.',
      )}
    >
      {rates.map(({ currency, rate, date }) => {
        const stale =
          rate == null ||
          date == null ||
          businessDaysSince(date) > STALE_AFTER_BUSINESS_DAYS;
        return (
          <Text
            key={currency}
            style={{
              ...styles.smallText,
              color: stale ? theme.errorText : theme.pageText,
            }}
          >
            {rate == null || date == null
              ? t('{{currency}}: no rate to {{base}}', { currency, base })
              : t('1 {{currency}} = {{rate}} {{base}}, as of {{date}}', {
                  currency,
                  rate: rate.toFixed(4),
                  base,
                  date,
                })}
            {stale && date != null && ` (${t('out of date')})`}
          </Text>
        );
      })}
    </SettingsRow>
  );
}
