const makeQuestion = (id, prompt, options, correctOptionIndex, explanation, source) => ({
  id, mediaType: 'standard', prompt, options, correctOptionIndex, explanation, source,
});

export const OFFLINE_QUESTION_BANK_FAMOUS_GAMES = Object.freeze({
  schemaVersion: 1,
  bankVersion: '1.0.0',
  locale: 'en',
  status: 'editorial-review',
  categoryId: 'gaming',
  subcategoryId: 'famous-games',
  questionCount: 20,
  mediaCounts: { standard: 20, image: 0 },
  questions: [
    makeQuestion('gaming.famous-games.0001', 'Which company developed the original Super Mario Bros. for the Nintendo Entertainment System?', ['Sega', 'Nintendo', 'Capcom', 'Konami'], 1, 'Nintendo developed and published Super Mario Bros. for the Famicom and NES.', 'Nintendo — https://www.nintendo.com/'),
    makeQuestion('gaming.famous-games.0002', 'In Minecraft, which material is required to build a basic Nether portal frame?', ['Obsidian', 'Bedrock', 'Iron blocks', 'Quartz'], 0, 'A basic Nether portal frame is built from obsidian blocks.', 'Minecraft — https://www.minecraft.net/'),
    makeQuestion('gaming.famous-games.0003', 'Which studio created the original The Legend of Zelda game?', ['Rare', 'Nintendo EAD', 'Square', 'Atlus'], 1, 'The original The Legend of Zelda was developed by Nintendo’s internal development team.', 'Nintendo — https://www.nintendo.com/'),
    makeQuestion('gaming.famous-games.0004', 'Which game series features the fictional region of Liberty City?', ['Grand Theft Auto', 'Red Dead Redemption', 'The Elder Scrolls', 'Watch Dogs'], 0, 'Liberty City is one of the recurring fictional settings in the Grand Theft Auto series.', 'Rockstar Games — https://www.rockstargames.com/'),
    makeQuestion('gaming.famous-games.0005', 'What is the primary objective in the classic arcade game Pac-Man?', ['Build a city', 'Collect all the dots while avoiding ghosts', 'Race to a finish line', 'Defeat a final boss with weapons'], 1, 'Pac-Man navigates a maze, eating dots and avoiding the four ghosts.', 'Bandai Namco — https://www.bandainamcoent.com/'),
    makeQuestion('gaming.famous-games.0006', 'Which game introduced the battle royale island known as Erangel?', ['Fortnite', 'Apex Legends', 'PUBG: Battlegrounds', 'Free Fire'], 2, 'Erangel is the original map associated with PUBG: Battlegrounds.', 'PUBG — https://www.pubg.com/'),
    makeQuestion('gaming.famous-games.0007', 'Which company publishes the FIFA football video game series now branded EA SPORTS FC?', ['Konami', 'Electronic Arts', 'Ubisoft', 'Take-Two Interactive'], 1, 'Electronic Arts publishes the football series that continued as EA SPORTS FC after the FIFA branding ended.', 'EA SPORTS — https://www.ea.com/games/ea-sports-fc'),
    makeQuestion('gaming.famous-games.0008', 'In Tetris, what is the name commonly given to the four-block geometric pieces?', ['Pawns', 'Tetrominoes', 'Dominoes', 'Hexominoes'], 1, 'Tetris pieces are tetrominoes, each made of four connected square blocks.', 'The Tetris Company — https://tetris.com/'),
    makeQuestion('gaming.famous-games.0009', 'Which game series is set in the post-apocalyptic wasteland of the Commonwealth in its fourth main installment?', ['Fallout', 'BioShock', 'Borderlands', 'Metro'], 0, 'Fallout 4 takes place in the Commonwealth, the post-apocalyptic version of the Boston area.', 'Bethesda — https://fallout.bethesda.net/'),
    makeQuestion('gaming.famous-games.0010', 'Which company created the Sonic the Hedgehog franchise?', ['Nintendo', 'Sega', 'Sony', 'Atari'], 1, 'Sega introduced Sonic the Hedgehog in 1991 as its flagship platform-game character.', 'Sega — https://www.sega.com/'),
    makeQuestion('gaming.famous-games.0011', 'Which game series includes the fictional continent of Tamriel?', ['Dragon Age', 'The Elder Scrolls', 'Dark Souls', 'The Witcher'], 1, 'The Elder Scrolls role-playing games are set primarily on the continent of Tamriel.', 'Bethesda — https://elderscrolls.bethesda.net/'),
    makeQuestion('gaming.famous-games.0012', 'In Among Us, what is the role of the player secretly trying to eliminate the Crewmates?', ['Engineer', 'Impostor', 'Guardian', 'Shapeshifter only'], 1, 'The Impostor attempts to sabotage the mission and eliminate Crewmates without being identified.', 'Innersloth — https://www.innersloth.com/games/among-us/'),
    makeQuestion('gaming.famous-games.0013', 'Which game series features the locations Raccoon City and the Spencer Mansion?', ['Silent Hill', 'Resident Evil', 'Dead Space', 'Dino Crisis'], 1, 'Raccoon City and the Spencer Mansion are central locations in the Resident Evil franchise.', 'Capcom — https://www.residentevil.com/'),
    makeQuestion('gaming.famous-games.0014', 'Which title is the first mainline game in the Dark Souls series?', ['Demon’s Souls', 'Dark Souls', 'Bloodborne', 'Sekiro: Shadows Die Twice'], 1, 'Dark Souls was the first game released under that series name; Demon’s Souls is a separate predecessor.', 'Bandai Namco — https://en.bandainamcoent.eu/dark-souls'),
    makeQuestion('gaming.famous-games.0015', 'Which game lets players explore the regions of Hyrule as Link in an open-world adventure released in 2017?', ['The Legend of Zelda: Breath of the Wild', 'The Legend of Zelda: Skyward Sword', 'The Legend of Zelda: Twilight Princess', 'The Legend of Zelda: The Wind Waker'], 0, 'Breath of the Wild introduced a large open-world version of Hyrule in 2017.', 'Nintendo — https://www.nintendo.com/'),
    makeQuestion('gaming.famous-games.0016', 'Which racing game franchise is developed by Playground Games and set in open-world locations?', ['Gran Turismo', 'Forza Horizon', 'Need for Speed', 'F1'], 1, 'Playground Games develops the open-world Forza Horizon series.', 'Xbox — https://www.xbox.com/games/forza-horizon'),
    makeQuestion('gaming.famous-games.0017', 'Which game features the fictional city of Night City?', ['Cyberpunk 2077', 'Deus Ex: Human Revolution', 'Watch Dogs 2', 'Sleeping Dogs'], 0, 'Cyberpunk 2077 takes place in Night City, a fictional city in the Cyberpunk setting.', 'CD PROJEKT RED — https://www.cyberpunk.net/'),
    makeQuestion('gaming.famous-games.0018', 'What is the name of the competitive mode in Overwatch in which two teams fight over objectives?', ['Conquest', 'Competitive Play', 'Warzone', 'Expedition'], 1, 'Overwatch includes Competitive Play, a ranked mode built around its team-based objective matches.', 'Overwatch — https://overwatch.blizzard.com/'),
    makeQuestion('gaming.famous-games.0019', 'Which game series features the assassin organizations known as the Hidden Ones and the Assassin Brotherhood?', ['Dishonored', 'Assassin’s Creed', 'Hitman', 'Thief'], 1, 'The Hidden Ones and Assassin Brotherhood belong to the Assassin’s Creed universe.', 'Ubisoft — https://www.ubisoft.com/game/assassins-creed'),
    makeQuestion('gaming.famous-games.0020', 'Which game is known for the phrase “The cake is a lie” and its physics-based portal puzzles?', ['Half-Life 2', 'Portal', 'The Talos Principle', 'Braid'], 1, 'The phrase is a memorable message encountered in Portal, a puzzle game built around a portal device.', 'Valve — https://www.thinkwithportals.com/')
  ]
});
