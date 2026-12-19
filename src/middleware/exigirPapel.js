// src/middleware/exigirPapel.js
// Uso: router.get('/equipe', autenticar, exigirPapel('admin'), listarEquipe)
// O dono passa em tudo. Os demais só passam se o papel estiver na lista.
export function exigirPapel(...permitidos) {
    return (req, res, next) => {
        const papel = req.usuario?.papel;
        if (papel === 'dono' || permitidos.includes(papel)) return next();
        return res.status(403).json({ message: 'Você não tem permissão para isso.' });
    };
}