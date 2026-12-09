import { Languages, Laptop, Moon, Sun, Users } from 'lucide-react'

import { ThemeChoice, useTheme } from '../context/ThemeContext'
import { LanguageChoice, MESSAGES, useI18n } from '../i18n'
import Segmented from './Segmented'

/** Theme (System / Light / Dark) and language (Team / English / Português), in the account menu. */
export default function ThemeSwitch() {
  const { theme, setTheme } = useTheme()
  const { t, choice, setChoice, teamLanguage } = useI18n()

  return (
    <div className="space-y-2.5">
      <Segmented<ThemeChoice>
        label={t.header.theme}
        value={theme}
        onChange={setTheme}
        options={[
          { value: 'system', label: t.header.themeSystem, icon: <Laptop size={13} /> },
          { value: 'light', label: t.header.themeLight, icon: <Sun size={13} /> },
          { value: 'dark', label: t.header.themeDark, icon: <Moon size={13} /> },
        ]}
      />
      <Segmented<LanguageChoice>
        label={t.header.language}
        value={choice}
        onChange={setChoice}
        options={[
          { value: 'team', label: t.header.languageTeam(teamLanguage.toUpperCase()), icon: <Users size={13} /> },
          { value: 'en', label: MESSAGES.en.languageName, icon: <Languages size={13} /> },
          { value: 'pt', label: MESSAGES.pt.languageName, icon: <Languages size={13} /> },
        ]}
      />
    </div>
  )
}
