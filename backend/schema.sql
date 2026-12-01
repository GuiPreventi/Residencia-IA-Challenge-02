CREATE TABLE IF NOT EXISTS Equipe (
        IdEquipe INTEGER PRIMARY KEY AUTOINCREMENT,
        NomeEquipe TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Usuario (
        IdUsuario INTEGER PRIMARY KEY AUTOINCREMENT,
        Login TEXT NOT NULL UNIQUE,
        Senha TEXT NOT NULL,
        IsRH INTEGER NOT NULL DEFAULT 0, -- 0 = Colaborador, 1 = RH
        IdEquipe INTEGER,
        FOREIGN KEY (IdEquipe) REFERENCES Equipe(IdEquipe) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS Avaliacao (
        IdAvaliacao INTEGER PRIMARY KEY AUTOINCREMENT,
        IdUsuario INTEGER NOT NULL,
        Data TEXT NOT NULL, -- Formato recomendado: YYYY-MM-DD
        ScoreGeral REAL,
        MargemErroGeral REAL,
        ScorePilaresJSON TEXT,      -- Ex: {"Exaustão": 3.8, "Distanciamento Mental": 3.1, ...}
        MargemErroPilaresJSON TEXT, -- Ex: {"Exaustão": 0.4, "Distanciamento Mental": 0.3, ...}
        FOREIGN KEY (IdUsuario) REFERENCES Usuario(IdUsuario) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Respostas (
        IdRespostas INTEGER PRIMARY KEY AUTOINCREMENT,
        IdAvaliacao INTEGER NOT NULL,
        Pilar TEXT NOT NULL,
        Pergunta TEXT NOT NULL,
        Resposta TEXT NOT NULL,
        Nota INTEGER NOT NULL,
        JustificativaAgente TEXT NOT NULL,
        FOREIGN KEY (IdAvaliacao) REFERENCES Avaliacao(IdAvaliacao) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS RelatorioEquipe (
        IdRelatorio INTEGER PRIMARY KEY AUTOINCREMENT,
        IdEquipe INTEGER NOT NULL,
        DataRelatorio TEXT NOT NULL, -- Formato recomendado: YYYY-MM ou YYYY-MM-DD
        ScoreGeral REAL,
        MargemErroGeral REAL,
        ScorePilaresJSON TEXT,
        MargemErroPilaresJSON TEXT,
        AnaliseAgente TEXT,
        ConclusaoAgente TEXT,
        FOREIGN KEY (IdEquipe) REFERENCES Equipe(IdEquipe) ON DELETE CASCADE
    );
