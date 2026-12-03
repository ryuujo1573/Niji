// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
	site: 'https://pub-architecture-atlas.coohom-5773.chatgpt.site',
	integrations: [
		starlight({
			title: 'Pub · Platform docs',
			customCss: ['./src/styles/global.css'],
			logo: { src: './public/favicon.svg' },
			sidebar: [
				{
					label: 'Architecture',
					items: [{ autogenerate: { directory: 'architecture' } }],
				},
				{ label: 'Interactive atlas', link: '/' },
				{ label: 'Overview', slug: 'overview' },
			],
		}),
	],
	vite: {
		plugins: [tailwindcss()],
	},
});
