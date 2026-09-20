import type { Plugin } from 'vite'
import { promises as fs } from 'node:fs'
import path from 'node:path'

// Server-side save — direct player feedback: "need a server side save function, so that I can
// quit browser and resume." Replaces localStorage (which only survives on the same browser
// profile/machine) with a JSON file on disk, served by this dev-server middleware: POST /api/save
// writes it, GET /api/load reads it, DELETE /api/save removes it (Reset World). ponytail: a single
// flat file, not a real database — this is a single-player local game, one save slot is all it
// needs; ~/.save/ is gitignored so playtest saves never land in version control.
const SAVE_PATH = path.resolve(import.meta.dirname, '.save/save.json')
const SAVE_ROUTE = '/api/save'

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

export function saveServerPlugin(): Plugin {
  return {
    name: 'minecraft-mini-save-server',
    configureServer(server) {
      server.middlewares.use(SAVE_ROUTE, async (req, res) => {
        try {
          if (req.method === 'POST') {
            const body = await readBody(req)
            await fs.mkdir(path.dirname(SAVE_PATH), { recursive: true })
            await fs.writeFile(SAVE_PATH, body, 'utf-8')
            res.statusCode = 204
            res.end()
            return
          }
          if (req.method === 'GET') {
            let data: string
            try {
              data = await fs.readFile(SAVE_PATH, 'utf-8')
            } catch {
              res.statusCode = 404 // no save on disk yet — fresh start, not an error
              res.end()
              return
            }
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(data)
            return
          }
          if (req.method === 'DELETE') {
            try {
              await fs.unlink(SAVE_PATH)
            } catch {
              // already gone — deleting a nonexistent save is a no-op, not a failure.
            }
            res.statusCode = 204
            res.end()
            return
          }
          res.statusCode = 405
          res.end()
        } catch {
          res.statusCode = 500
          res.end()
        }
      })
    },
  }
}
