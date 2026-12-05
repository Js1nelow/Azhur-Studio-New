import { useState } from 'react';
import type React from 'react';

/**
 * Custom hook that encapsulates phone input state and formatting logic.
 * Handles Russian phone numbers (7/8/9 prefix), international numbers,
 * and backspace/clearing behavior.
 */
export function usePhoneInput() {
  const [phone, setPhone] = useState('');

  const isPhoneValid = phone.replace(/\D/g, '').length >= 11;

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value;
    
    if (!input) {
      setPhone('');
      return;
    }

    const isDeleting = Boolean(phone && input.length < phone.length);
    let numbers = input.replace(/\D/g, '');

    if (!numbers) {
      setPhone(isDeleting ? '' : '+');
      return;
    }

    // Let user cleanly backspace past the auto-inserted "+7 (" prefix
    if (isDeleting && (phone === '+7 (' || phone === '+7') && numbers === '7') {
      setPhone('');
      return;
    }

    // Preserve non-+7 international numbers when the user explicitly starts with "+"
    if (input.startsWith('+') && numbers[0] !== '7') {
      setPhone('+' + numbers.substring(0, 15));
      return;
    }

    if (numbers[0] === '8') {
      numbers = '7' + numbers.substring(1);
    } else if (numbers[0] !== '7') {
      numbers = '7' + numbers;
    }

    let formatted = '+7 (';
    if (numbers.length > 1) formatted += numbers.substring(1, 4);
    if (numbers.length >= 5) formatted += ') ' + numbers.substring(4, 7);
    if (numbers.length >= 8) formatted += '-' + numbers.substring(7, 9);
    if (numbers.length >= 10) formatted += '-' + numbers.substring(9, 11);

    setPhone(formatted);
  };

  const resetPhone = () => {
    setPhone('');
  };

  return { phone, setPhone, handlePhoneChange, isPhoneValid, resetPhone };
}
