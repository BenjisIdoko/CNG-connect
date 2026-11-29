/** Every place a driver can pick as their home state: the FCT first, then the 36 states. */
export const HOME_STATES: readonly string[] = [
  'Abuja FCT',
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi',
  'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba',
  'Yobe', 'Zamfara',
];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The list to show in a state picker: the full list, plus the driver's saved state if it is not in it. */
export function homeStateOptions(current?: string): string[] {
  const saved = current?.trim();
  if (!saved || HOME_STATES.some((s) => same(s, saved))) return [...HOME_STATES];
  return [...HOME_STATES, saved];
}
