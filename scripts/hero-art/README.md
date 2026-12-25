# As cenas do site

Cada imagem em `src/assets/brand/` é um instante de uma partida de verdade do simulador, jogada
pelos robôs de IA e desenhada com os modelos 3D do jogo. Nada é posicionado à mão.

1. `npx tsx scripts/hero-art/moments.ts 7001 scratch/w` joga uma partida (semente 7001) e salva os
   instantes com bolas no ar ou com a hive virando. O nome do arquivo é `semente-tick`.
2. `npx vite --port 5199`
3. Abra `http://localhost:5199/scripts/hero-art/hero.html?w=/scratch/w/7001-2723.json&c=...&t=...`
   e salve o canvas. `c` é a câmera, `t` o alvo, `fov` a abertura, `off` desloca o quadro,
   `trail=0` tira o rastro das bolas, `dpr` aumenta a resolução.
4. Exporte em WebP, qualidade 80.

| imagem | janela | parâmetros |
|---|---|---|
| `arremesso` | 1600x900, dpr 1.5 | `w=7001-2723 c=-128,32,27 t=0,26,30 fov=40 off=-0.13,0` |
| `arremesso-celular` | 700x1100, dpr 1.5 | `w=7001-2723 c=-118,50,24 t=0,18,28 fov=76 off=0,-0.085` |
| `robo` | 1000x640 | `w=7002-2933 c=-44,58,9 t=2,40,10 fov=40 trail=0` |
| `flor` | 1000x640 | `w=7001-2723 c=-26,30,15 t=-14,64,8 fov=50 trail=0` |
| `campo` | 1000x640 | `w=7002-2762 c=110,-100,62 t=6,0,20 fov=40 trail=0` |
| `hive` | 1000x640 | `w=7001-3388 c=-64,40,42 t=-8,-4,46 fov=34 trail=0` |
| `hive-dupla` | 1000x640 | `w=7002-1661 c=-62,-46,32 t=-10,0,45 fov=34 trail=0` |
| `alto` | 1000x640 | `w=7003-2849 c=0,-20,190 t=0,6,0 fov=42 trail=0` |
| `dois-robos` | 1000x640 | `w=7003-2849 c=-2,76,17 t=-3,28,11 fov=50 trail=0` |

O tick de um instante muda se a física ou a IA mudar; nesse caso, escolha outro parecido.

Se houver bola no ar, o robô que a lançou e o arco precisam aparecer no quadro. Nas outras cenas, use um
instante sem bola voando.
