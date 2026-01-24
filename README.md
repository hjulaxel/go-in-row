# go-in-row

Online board game platform - Project file structure

## Structure

### Frontend (TypeScript + React)
```
frontend/
├── src/
│   ├── components/
│   │   ├── Board/
│   │   ├── Game/
│   │   └── Auth/
│   ├── pages/
│   ├── services/
│   ├── types/
│   └── utils/
├── public/
├── package.json
├── tsconfig.json
├── vite.config.ts
├── Dockerfile
└── .env.example
```

### Backend (Python + FastAPI)
```
backend/
├── app/
│   ├── models/
│   ├── schemas/
│   ├── api/
│   ├── game_logic/
│   ├── bot/
│   ├── websocket/
│   └── utils/
├── tests/
├── requirements.txt
├── Dockerfile
└── .env.example
```

### Root
- `.gitignore` - Git ignore patterns
- `docker-compose.yml` - Docker orchestration
- `README.md` - This file

## Next Steps

Files are currently empty placeholders. Implementation to follow.
