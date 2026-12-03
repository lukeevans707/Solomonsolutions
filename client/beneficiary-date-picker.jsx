import dayjs from 'dayjs';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { dateInputValue } from './date-input-value.js';
import { useState } from 'react';

const theme = createTheme({
  palette: { primary: { main: '#0051ba' } },
  shape: { borderRadius: 8 },
  typography: { fontFamily: 'Arial, system-ui, sans-serif' },
  components: {
    MuiPickersDay: { styleOverrides: { root: { minWidth: 44, minHeight: 44 } } },
    MuiIconButton: { styleOverrides: { root: { minWidth: 44, minHeight: 44 } } },
  },
});

const field = document.querySelector('[data-beneficiary-date-field]');
if (field) {
  const native = field.querySelector('[data-native-date]');
  const nativeLabel = field.querySelector('[data-native-date-label]');
  const mount = field.querySelector('[data-mui-date-picker]');
  const form = native.form;
  let invalid = false;

  function BeneficiaryDatePicker() {
    const [value, setValue] = useState(native.value ? dayjs(native.value) : null);
    const [error, setError] = useState(false);
    const setPickerError = (reason) => {
      invalid = Boolean(reason);
      setError(invalid);
    };

    return (
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <DatePicker
          label="Birth date"
          value={value}
          minDate={dayjs(native.min)}
          maxDate={dayjs(native.max)}
          format="DD/MM/YYYY"
          onChange={(next, context) => {
            setValue(next);
            const serialized = dateInputValue(next);
            if (serialized === null || context.validationError) {
              setPickerError(true);
              return;
            }
            native.value = serialized;
            native.dispatchEvent(new Event('input', { bubbles: true }));
            native.dispatchEvent(new Event('change', { bubbles: true }));
            setPickerError(false);
          }}
          onError={setPickerError}
          slotProps={{
            textField: {
              fullWidth: true,
              error,
              helperText: error ? 'Enter a real date from 1 January 1900 through today.' : undefined,
            },
          }}
        />
      </LocalizationProvider>
    );
  }

  try {
    const root = createRoot(mount);
    flushSync(() => root.render(<ThemeProvider theme={theme}><BeneficiaryDatePicker /></ThemeProvider>));
    native.removeAttribute('min');
    native.removeAttribute('max');
    native.hidden = true;
    nativeLabel.hidden = true;
    mount.hidden = false;
    form.addEventListener('submit', (event) => {
      if (invalid) {
        event.preventDefault();
        mount.querySelector('input')?.focus();
      }
    });
  } catch (error) {
    console.error('Could not start beneficiary date picker; using browser date input.', error);
  }
}
