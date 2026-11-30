export const OFFLINE_QUESTION_BANK_PILOT = Object.freeze({
  schemaVersion: 1,
  bankVersion: "0.1.0-pilot",
  locale: "en",
  status: "editorial-pilot",
  categoryId: "space",
  subcategoryId: "solar-system",
  questionCount: 20,
  mediaCounts: { standard: 15, image: 5 },
  questions: [
    { id: "space.solar-system.pilot.0001", mediaType: "standard", prompt: "Which planet is the largest in the Solar System?", options: ["Saturn", "Jupiter", "Neptune", "Earth"], correctOptionIndex: 1, explanation: "Jupiter is the largest planet by both diameter and mass.", source: "NASA Solar System Exploration — https://science.nasa.gov/jupiter/" },
    { id: "space.solar-system.pilot.0002", mediaType: "standard", prompt: "Which planet is best known for its extensive, bright ring system?", options: ["Mars", "Mercury", "Saturn", "Venus"], correctOptionIndex: 2, explanation: "Saturn's broad ring system is the most prominent and easily observed in the Solar System.", source: "NASA Solar System Exploration — https://science.nasa.gov/saturn/" },
    { id: "space.solar-system.pilot.0003", mediaType: "standard", prompt: "Which planet is closest to the Sun?", options: ["Venus", "Earth", "Mercury", "Mars"], correctOptionIndex: 2, explanation: "Mercury follows the innermost orbit around the Sun.", source: "NASA Solar System Exploration — https://science.nasa.gov/mercury/" },
    { id: "space.solar-system.pilot.0004", mediaType: "standard", prompt: "Which planet has the highest average surface temperature?", options: ["Mercury", "Venus", "Mars", "Jupiter"], correctOptionIndex: 1, explanation: "Venus has an extremely dense carbon-dioxide atmosphere that traps heat through a powerful greenhouse effect.", source: "NASA Solar System Exploration — https://science.nasa.gov/venus/" },
    { id: "space.solar-system.pilot.0005", mediaType: "standard", prompt: "Which planet is commonly known as the Red Planet?", options: ["Mars", "Venus", "Neptune", "Uranus"], correctOptionIndex: 0, explanation: "Iron minerals in Martian dust and rocks oxidize, giving much of the planet its reddish appearance.", source: "NASA Solar System Exploration — https://science.nasa.gov/mars/" },
    { id: "space.solar-system.pilot.0006", mediaType: "standard", prompt: "How many planets are officially recognized in the Solar System?", options: ["7", "8", "9", "10"], correctOptionIndex: 1, explanation: "The Solar System has eight planets, from Mercury through Neptune.", source: "NASA Solar System Exploration — https://science.nasa.gov/solar-system/planets/" },
    { id: "space.solar-system.pilot.0007", mediaType: "standard", prompt: "The largest moon in the Solar System orbits which planet?", options: ["Saturn", "Earth", "Jupiter", "Neptune"], correctOptionIndex: 2, explanation: "Ganymede, the largest natural satellite in the Solar System, orbits Jupiter.", source: "NASA Solar System Exploration — https://science.nasa.gov/jupiter/moons/" },
    { id: "space.solar-system.pilot.0008", mediaType: "standard", prompt: "What is the name of Jupiter's largest moon?", options: ["Titan", "Europa", "Ganymede", "Phobos"], correctOptionIndex: 2, explanation: "Ganymede is Jupiter's largest moon and the largest moon in the Solar System.", source: "NASA Solar System Exploration — https://science.nasa.gov/jupiter/moons/" },
    { id: "space.solar-system.pilot.0009", mediaType: "standard", prompt: "Which planet rotates with an extreme axial tilt, essentially on its side?", options: ["Uranus", "Earth", "Mars", "Mercury"], correctOptionIndex: 0, explanation: "Uranus has an axial tilt of about 98 degrees, making its rotation unusually sideways.", source: "NASA Solar System Exploration — https://science.nasa.gov/uranus/" },
    { id: "space.solar-system.pilot.0010", mediaType: "standard", prompt: "Which is the farthest recognized planet from the Sun?", options: ["Saturn", "Uranus", "Neptune", "Jupiter"], correctOptionIndex: 2, explanation: "Neptune is the eighth and most distant recognized planet from the Sun.", source: "NASA Solar System Exploration — https://science.nasa.gov/neptune/" },
    { id: "space.solar-system.pilot.0011", mediaType: "standard", prompt: "The main asteroid belt lies between the orbits of which two planets?", options: ["Earth and Mars", "Mars and Jupiter", "Jupiter and Saturn", "Venus and Earth"], correctOptionIndex: 1, explanation: "The main asteroid belt occupies the region between Mars and Jupiter.", source: "NASA Solar System Exploration — https://science.nasa.gov/solar-system/asteroids/" },
    { id: "space.solar-system.pilot.0012", mediaType: "standard", prompt: "What is the name of the largest known volcano in the Solar System?", options: ["Mount Etna", "Olympus Mons", "Mount Vesuvius", "Mauna Loa"], correctOptionIndex: 1, explanation: "Olympus Mons is a giant shield volcano on Mars and the largest known volcano in the Solar System.", source: "NASA Mars Exploration — https://science.nasa.gov/mars/" },
    { id: "space.solar-system.pilot.0013", mediaType: "standard", prompt: "Which planet has the shortest orbital period around the Sun?", options: ["Mercury", "Venus", "Earth", "Mars"], correctOptionIndex: 0, explanation: "Mercury completes one orbit in about 88 Earth days, the shortest planetary year.", source: "NASA Solar System Exploration — https://science.nasa.gov/mercury/" },
    { id: "space.solar-system.pilot.0014", mediaType: "standard", prompt: "The Great Red Spot is a long-lived storm in the atmosphere of which planet?", options: ["Neptune", "Jupiter", "Saturn", "Uranus"], correctOptionIndex: 1, explanation: "The Great Red Spot is a gigantic, long-lived anticyclonic storm in Jupiter's atmosphere.", source: "NASA Solar System Exploration — https://science.nasa.gov/jupiter/" },
    { id: "space.solar-system.pilot.0015", mediaType: "standard", prompt: "What is the name of Earth's natural satellite?", options: ["Titan", "The Moon", "Europa", "Triton"], correctOptionIndex: 1, explanation: "Earth's only natural satellite is commonly called the Moon.", source: "NASA Solar System Exploration — https://science.nasa.gov/moon/" },
    { id: "space.solar-system.pilot.0016", mediaType: "image", prompt: "Which planet is shown in this image?", options: ["Jupiter", "Saturn", "Uranus", "Neptune"], correctOptionIndex: 1, explanation: "The broad, bright ring system surrounding the planet identifies Saturn.", imageAsset: "assets/question-bank/space-solar-system/saturn.svg", source: "Original NEXIRA vector illustration; factual reference: NASA — https://science.nasa.gov/saturn/" },
    { id: "space.solar-system.pilot.0017", mediaType: "image", prompt: "The prominent oval storm shown here is known by what name?", options: ["Olympus Mons", "The Great Red Spot", "The Great Dark Spot", "Cassini Division"], correctOptionIndex: 1, explanation: "The Great Red Spot is a huge storm system in Jupiter's atmosphere.", imageAsset: "assets/question-bank/space-solar-system/jupiter-great-red-spot.svg", source: "Original NEXIRA vector illustration; factual reference: NASA — https://science.nasa.gov/jupiter/" },
    { id: "space.solar-system.pilot.0018", mediaType: "image", prompt: "This enormous shield volcano is located on which planet?", options: ["Earth", "Mars", "Venus", "Mercury"], correctOptionIndex: 1, explanation: "Olympus Mons is a giant shield volcano located on Mars.", imageAsset: "assets/question-bank/space-solar-system/olympus-mons.svg", source: "Original NEXIRA vector illustration; factual reference: NASA — https://science.nasa.gov/mars/" },
    { id: "space.solar-system.pilot.0019", mediaType: "image", prompt: "Which planet is represented with the extreme axial tilt shown here?", options: ["Uranus", "Neptune", "Venus", "Earth"], correctOptionIndex: 0, explanation: "Uranus rotates with an axial tilt of about 98 degrees, close to lying on its side.", imageAsset: "assets/question-bank/space-solar-system/uranus-axial-tilt.svg", source: "Original NEXIRA educational diagram; factual reference: NASA — https://science.nasa.gov/uranus/" },
    { id: "space.solar-system.pilot.0020", mediaType: "image", prompt: "Which planet is shown in this image?", options: ["Uranus", "Neptune", "Earth", "Jupiter"], correctOptionIndex: 1, explanation: "Neptune's deep blue appearance and visible atmospheric features identify the planet.", imageAsset: "assets/question-bank/space-solar-system/neptune.svg", source: "Original NEXIRA vector illustration; factual reference: NASA — https://science.nasa.gov/neptune/" }
  ]
});

export function validateQuestionBankPilot(bank = OFFLINE_QUESTION_BANK_PILOT) {
  const errors = [];
  if (bank.schemaVersion !== 1) errors.push("Unsupported schemaVersion.");
  if (!bank.categoryId?.trim() || !bank.subcategoryId?.trim()) errors.push("Bank taxonomy mapping is required.");
  if (!Array.isArray(bank.questions)) return ["questions must be an array."];
  if (!Number.isInteger(bank.questionCount) || bank.questions.length !== bank.questionCount) errors.push("Question count does not match the bank manifest.");
  const ids = new Set();
  const counts = { standard: 0, image: 0 };
  for (const question of bank.questions) {
    if (!question.id || ids.has(question.id)) errors.push("Question IDs must be present and unique.");
    ids.add(question.id);
    if (!question.prompt?.trim()) errors.push(`${question.id}: prompt is required.`);
    if (!Array.isArray(question.options) || question.options.length !== 4 || question.options.some((option) => !option?.trim())) errors.push(`${question.id}: exactly four non-empty options are required.`);
    if (!Number.isInteger(question.correctOptionIndex) || question.correctOptionIndex < 0 || question.correctOptionIndex > 3) errors.push(`${question.id}: correctOptionIndex must be between 0 and 3.`);
    if (!question.explanation?.trim() || !question.source?.trim()) errors.push(`${question.id}: explanation and source are required.`);
    if (!(question.mediaType in counts)) errors.push(`${question.id}: unsupported mediaType.`);
    else counts[question.mediaType] += 1;
    if (question.mediaType === "image" && !question.imageAsset) errors.push(`${question.id}: imageAsset is required for image questions.`);
    if (question.mediaType === "standard" && question.imageAsset) errors.push(`${question.id}: standard questions must not carry imageAsset.`);
  }
  if (!bank.mediaCounts || counts.standard !== bank.mediaCounts.standard || counts.image !== bank.mediaCounts.image) errors.push("Question media counts do not match the bank manifest.");
  return errors;
}
