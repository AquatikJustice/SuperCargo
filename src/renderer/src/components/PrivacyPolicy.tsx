import React from 'react'
import { C, F } from '../theme'

// shown in onboarding and settings
export const PRIVACY_UPDATED = '2026-12-18'

interface Section {
  heading: string
  body: string[]
}

const SECTIONS: Section[] = [
  {
    heading: 'The short version',
    body: [
      'SuperCargo runs on your PC. It reads your Star Citizen game log to track your contracts, and if you turn it on, reads your screen to fill in contract details.',
      'It sends an anonymous usage snapshot, which you can turn off in Settings, and any box sizes you corrected. Everything else it uploads is opt-in.'
    ]
  },
  {
    heading: 'What it reads on your PC',
    body: [
      'Your Game.log, to see when you accept, finish or abandon a contract. With the game feed on, it also gets your location, ship and shard from it. The log never leaves your PC.'
    ]
  },
  {
    heading: 'Game feed (optional, off by default)',
    body: [
      'Paste a Game Telemetry passphrase into Settings and SuperCargo reads the telemetry feed the game runs on your PC: your location, ship, quantum travel and shard. It uses them to pick your ship, plan your route from where you are, and count down your quantum jumps.',
      "It only reads and never sends anything to the game. Your location, shard and quantum travel aren't uploaded or shared with your crew. To stop it, click TURN OFF under Settings > Game Feed."
    ]
  },
  {
    heading: 'Screen capture (OCR)',
    body: [
      "Off by default. When it's on, SuperCargo screenshots your display and reads the contract panel, mostly for the max box size, which the game log doesn't have.",
      "The screenshot is read on your PC and isn't saved or sent anywhere unless you've joined the training program below.",
      "It grabs the whole screen for a moment, so anything else on screen is in it while it's read. Settings lets you turn capture off, change its hotkey or shrink the capture area."
    ]
  },
  {
    heading: 'Helping improve recognition (optional, off by default)',
    body: [
      'If you turn this on, SuperCargo uploads a cropped grayscale image of the contract panel with the text you confirmed, to train a better reader.',
      'Uploads carry a random ID made on your PC and nothing else about you. Turn it off in Settings and uploads stop.'
    ]
  },
  {
    heading: 'Anonymous usage stats (on by default)',
    body: [
      "About once a day SuperCargo sends a random device ID, the app version and platform, which OCR engine you use and how many of its readings you corrected, your screen and game resolution, the ships you've hauled with, and a few settings. It tells us how many people use the app and which features are worth working on.",
      'It never includes your contracts, screenshots, game log or anything personal.',
      'Turn it off under Settings > Usage Stats.'
    ]
  },
  {
    heading: 'Box sizes from other players',
    body: [
      'When you accept a contract, SuperCargo asks for box sizes other players reported for that kind of contract. It sends only the game version and the contract type.',
      'When a contract ends, any box sizes you corrected on it are sent: commodity, SCU, your box sizes, pickup and destination, plus the contract type, its mission ID, how it ended, the app version, and the random device ID. Each device counts once per contract line.',
      "This is how SuperCargo fills in box sizes, so it can't be turned off."
    ]
  },
  {
    heading: 'Crew Mode (only while you are in a crew)',
    body: [
      'Starting or joining a crew signs your PC in anonymously, with no name, email or password, so only people with the crew code can see the run.',
      "While a crew is open, the leader's manifest, route and cargo plan go to the crew server, and the name each person enters shows on the crew list. Crews left open are deleted after a day."
    ]
  },
  {
    heading: 'Where your data lives',
    body: [
      "Settings, manifest, history and saved OCR samples stay in SuperCargo's app-data folder on your PC. Delete that folder and they're gone."
    ]
  },
  {
    heading: "What it doesn't do",
    body: [
      "No accounts, no ads, no third-party trackers, and your data is never sold. SuperCargo only goes online for update checks, ship and location data updates, the usage snapshot, box sizes, Crew Mode while you're in a crew, and training uploads if you opted in. The game feed only talks to the game on your PC."
    ]
  },
  {
    heading: 'Not affiliated with CIG',
    body: [
      'SuperCargo is an unofficial fan-made tool, not affiliated with, endorsed by or sponsored by Cloud Imperium Games. Star Citizen and related marks are trademarks of their owners.'
    ]
  },
  {
    heading: 'Questions',
    body: ['Ask on the SuperCargo Discord: discord.gg/GyjvYRTJfk']
  },
  {
    heading: 'Changes',
    body: [`This page changes when the app does. Last updated ${PRIVACY_UPDATED}.`]
  }
]

export default function PrivacyPolicy(): React.ReactElement {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {SECTIONS.map((s) => (
        <section key={s.heading}>
          <h3
            style={{
              margin: '0 0 8px',
              fontFamily: F.display,
              fontSize: 16,
              letterSpacing: '0.08em',
              color: C.acc,
              textTransform: 'uppercase'
            }}
          >
            {s.heading}
          </h3>
          {s.body.map((p, i) => (
            <p
              key={i}
              style={{
                margin: '0 0 8px',
                fontFamily: F.body,
                fontSize: 15,
                lineHeight: 1.6,
                color: C.textBody
              }}
            >
              {p}
            </p>
          ))}
        </section>
      ))}
    </div>
  )
}
