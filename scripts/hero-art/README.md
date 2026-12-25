# Arte do destaque da tela inicial

`src/assets/brand/campo-biobuzz.webp` é um render do modelo 3D do campo que o próprio jogo usa
(`public/models/biobuzz/`). Para refazer:

1. `npx vite --port 5199`
2. Abra `http://localhost:5199/scripts/hero-art/hero.html?fov=36&c=-62,-118,32&t=-46,0,33&hi`
   numa janela de 1500x600 e salve o canvas. `c` é a posição da câmera, `t` é para onde ela olha.
3. Reduza para 2000x800 e exporte em WebP, qualidade 80.
